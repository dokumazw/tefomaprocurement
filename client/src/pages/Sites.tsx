import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { adminAPI } from '../lib/api';
import { useToast } from '../components/Toast';
import PageHeader from '../components/PageHeader';
import { ModalFooter } from '../components/Modal';
import Drawer from '../components/Drawer';
import TableSkeleton from '../components/TableSkeleton';
import { Download, FileSpreadsheet, Loader2, MapPin, Plus, Upload, XCircle } from 'lucide-react';
import { PROVINCES } from '../lib/constants';
import { validateSite, validateSiteImport } from '@fossil/shared';
import FieldError from '../components/FieldError';
import { FormSteps } from '../components/FormSteps';
import { useFormValidation } from '../lib/useFormValidation';
import { downloadSiteTemplate, parseSiteFile, type SiteImportRow } from '../lib/siteImport';

const UPLOAD_STEPS = [
  { label: 'Upload', description: 'Choose the spreadsheet' },
  { label: 'Preview', description: 'Check the sites' },
  { label: 'Result', description: 'Added, updated, failed' }
];

const emptyForm = {
  code: '',
  name: '',
  type: 'site',
  hasLocalStore: true,
  status: 'active',
  street: '',
  city: '',
  province: '',
  postalCode: ''
};

export default function Sites() {
  const { showToast } = useToast();
  const [sites, setSites] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const navigate = useNavigate();

  // Uploading a sheet of sites.
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [showUpload, setShowUpload] = useState(false);
  const [uploadRows, setUploadRows] = useState<SiteImportRow[]>([]);
  const [uploadFileName, setUploadFileName] = useState('');
  const [uploadProblem, setUploadProblem] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState<any>(null);
  const uploadCheck = useFormValidation(validateSiteImport, { sites: uploadRows });
  // Each problem in the sheet, by row as the spreadsheet numbers them (the headings are row 1).
  const uploadProblems = Object.entries(uploadCheck.errors).map(([field, message]) => {
    const match = /^sites\.(\d+)\./.exec(field);
    if (!match) return { field, row: -1, label: '', message };
    const row = Number(match[1]);
    const name = uploadRows[row]?.code || uploadRows[row]?.name;
    return { field, row, label: `Row ${row + 2}${name ? ` (${name})` : ''}`, message };
  });
  const uploadRowsWithProblems = new Set(uploadProblems.map((problem) => problem.row));
  const knownCodes = new Set(sites.map((site) => String(site.code || '').toUpperCase()));

  const toPayload = (values: typeof emptyForm) => ({
    code: values.code.trim(),
    name: values.name.trim(),
    type: values.type,
    hasLocalStore: values.hasLocalStore,
    status: values.status,
    address: {
      street: values.street.trim(),
      city: values.city.trim(),
      province: values.province,
      postalCode: values.postalCode.trim()
    }
  });
  const validation = useFormValidation(
    (values: typeof emptyForm) => validateSite(toPayload(values), { isNew: !editing }),
    form
  );

  useEffect(() => {
    load();
  }, []);

  const load = async () => {
    try {
      setLoading(true);
      const res = await adminAPI.getSites({ includeInactive: 'true' });
      setSites(res.data.data || []);
    } catch (error: any) {
      showToast(error.response?.data?.message || 'Failed to load sites', 'error');
    } finally {
      setLoading(false);
    }
  };

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    validation.reset();
    setShowModal(true);
  };

  const openEdit = (site: any) => {
    setEditing(site);
    setForm({
      code: site.code || '',
      name: site.name || '',
      type: site.type || 'site',
      hasLocalStore: site.hasLocalStore !== false,
      status: site.status || 'active',
      street: site.address?.street || '',
      city: site.address?.city || '',
      province: site.address?.province || '',
      postalCode: site.address?.postalCode || ''
    });
    validation.reset();
    setShowModal(true);
  };

  const handleSave = async () => {
    if (!validation.check()) return;
    const payload = toPayload(form);

    try {
      setSaving(true);
      if (editing) {
        await adminAPI.updateSite(editing._id, payload);
        showToast('Site updated', 'success');
      } else {
        await adminAPI.createSite(payload);
        showToast('Site created', 'success');
      }
      setShowModal(false);
      load();
    } catch (error: any) {
      if (!validation.fromServer(error)) {
        showToast(error.response?.data?.message || 'Failed to save site', 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadProblem('');
    setUploadResult(null);
    setUploadFileName(file.name);
    try {
      const { rows, problem } = await parseSiteFile(file);
      setUploadRows(rows);
      if (problem) {
        setUploadProblem(problem);
        uploadCheck.reset();
      } else {
        // Check the rows straight away, so any problems show with the preview.
        uploadCheck.check({ sites: rows });
      }
    } catch {
      setUploadProblem('Could not read this file. Use the .xlsx or .csv template.');
      setUploadRows([]);
      uploadCheck.reset();
    }
  };

  const doUpload = async () => {
    if (uploadRows.length === 0) return;
    if (!uploadCheck.check()) return;
    try {
      setUploading(true);
      const res = await adminAPI.importSites(uploadRows);
      setUploadResult(res.data);
      showToast(res.data.message || 'Upload complete', res.data.summary?.failed ? 'info' : 'success');
      load();
    } catch (error: any) {
      if (!uploadCheck.fromServer(error)) {
        showToast(error.response?.data?.message || 'Upload failed', 'error');
      }
    } finally {
      setUploading(false);
    }
  };

  const closeUpload = () => {
    setShowUpload(false);
    setUploadRows([]);
    setUploadFileName('');
    setUploadProblem('');
    setUploadResult(null);
    uploadCheck.reset();
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this site?')) return;
    try {
      await adminAPI.deleteSite(id);
      showToast('Site deleted', 'success');
      load();
    } catch (error: any) {
      showToast(error.response?.data?.message || 'Failed to delete site', 'error');
    }
  };

  return (
    <div className="p-8">
      <PageHeader
        title="Sites & Locations"
        subtitle="The sites requests are raised for, and the stores that hold stock and take deliveries"
        bottomSpacing="mb-4"
      />

      <div className="mb-4 flex items-center gap-3">
        <button
          type="button"
          onClick={openCreate}
          className="flex items-center justify-center gap-1.5 px-3 py-2 text-sm bg-primary text-white rounded-lg font-medium hover:bg-primary-dark transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          Add site
        </button>
        <button
          type="button"
          onClick={() => setShowUpload(true)}
          className="flex items-center justify-center gap-1.5 px-3 py-[7px] text-sm border border-gray-300 text-gray-700 rounded-lg font-medium hover:bg-gray-50 transition-colors whitespace-nowrap shrink-0"
        >
          <Upload className="h-4 w-4" />
          Upload sites
        </button>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Code</th>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Name</th>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Type</th>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Status</th>
              <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Location</th>
              <th className="text-right py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Actions</th>
            </tr>
          </thead>
          {loading ? (
            <TableSkeleton cols={6} />
          ) : sites.length === 0 ? (
            <tbody><tr><td colSpan={6} className="text-center py-12 text-gray-500">
              <MapPin className="h-12 w-12 text-gray-300 mx-auto mb-4" />
              <p>No sites configured yet.</p>
            </td></tr></tbody>
          ) : (
            <tbody>
              {sites.map((site) => (
                <tr key={site._id} className="odd:bg-white even:bg-primary/[0.035] hover:bg-primary/[0.07] transition-colors">
                  <td className="py-2 px-3 border-b border-gray-100 font-mono text-xs text-gray-500">{site.code}</td>
                  <td className="py-2 px-3 border-b border-gray-100 font-medium text-gray-900">{site.name}</td>
                  <td className="py-2 px-3 border-b border-gray-100">
                    <div className="flex flex-wrap gap-1.5 text-xs">
                      <span className="px-2 py-0.5 rounded-full bg-gray-100 text-gray-700 uppercase">{site.type}</span>
                      {site.hasLocalStore && (
                        <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-700">Local store</span>
                      )}
                    </div>
                  </td>
                  <td className="py-2 px-3 border-b border-gray-100">
                    <span className={`px-2 py-0.5 rounded-full text-xs ${site.status === 'active' ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'}`}>
                      {site.status}
                    </span>
                  </td>
                  <td className="py-2 px-3 border-b border-gray-100 text-gray-600">
                    {site.address?.city ? [site.address.city, site.address.province].filter(Boolean).join(', ') : '—'}
                  </td>
                  <td className="py-2 px-3 border-b border-gray-100 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => navigate(`/app/reports?tab=sites&site=${site._id}`)}
                        className="px-2 py-1 text-xs border border-gray-300 rounded text-gray-700 hover:bg-gray-50 transition-colors"
                      >
                        Expenditure
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(site)}
                        className="px-2 py-1 text-xs border border-primary rounded bg-primary text-white hover:bg-primary-dark transition-colors"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(site._id)}
                        className="px-2 py-1 text-xs border border-red-200 rounded text-red-700 hover:bg-red-50 transition-colors"
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          )}
        </table>
      </div>

      <Drawer isOpen={showModal} onClose={() => setShowModal(false)} title={editing ? 'Edit site' : 'Add site'} size="lg">
        <div ref={validation.formRef} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Code</label>
              <input
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                disabled={Boolean(editing)}
                className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm disabled:bg-gray-50"
                placeholder="HQ"
                maxLength={20}
                {...validation.invalid('code')}
              />
              <FieldError message={validation.errors.code} />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Type</label>
              <select
                value={form.type}
                onChange={(e) => setForm({ ...form, type: e.target.value })}
                className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm"
              >
                <option value="hq">HQ</option>
                <option value="site">Site</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Name</label>
            <input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm"
              maxLength={120}
              {...validation.invalid('name')}
            />
            <FieldError message={validation.errors.name} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">City</label>
              <input
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
                className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm"
                {...validation.invalid('city')}
              />
              <FieldError message={validation.errors.city} />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Province</label>
              <select
                value={form.province}
                onChange={(e) => setForm({ ...form, province: e.target.value })}
                className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm"
              >
                <option value="">Select</option>
                {PROVINCES.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={form.hasLocalStore}
              onChange={(e) => setForm({ ...form, hasLocalStore: e.target.checked })}
            />
            Has local store inventory
          </label>
          <ModalFooter>
            <button type="button" onClick={() => setShowModal(false)} className="px-4 py-2 text-sm font-medium border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors">
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-primary rounded-lg hover:bg-primary-dark transition-colors disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </ModalFooter>
        </div>
      </Drawer>

      {/* Upload a sheet of sites */}
      <Drawer
        isOpen={showUpload}
        onClose={closeUpload}
        title="Upload sites"
        size="xl"
        footer={
          <>
            <button
              type="button"
              onClick={closeUpload}
              className="px-3 py-[7px] text-sm border border-gray-300 text-gray-700 font-medium rounded-lg hover:bg-gray-50 transition-colors"
            >
              {uploadResult ? 'Close' : 'Cancel'}
            </button>
            {!uploadResult && (
              <button
                type="button"
                onClick={doUpload}
                disabled={uploading || uploadRows.length === 0}
                className="flex items-center gap-1.5 px-3 py-2 text-sm bg-primary text-white font-medium rounded-lg hover:bg-primary-dark transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                Upload {uploadRows.length > 0 ? `${uploadRows.length} site${uploadRows.length > 1 ? 's' : ''}` : ''}
              </button>
            )}
          </>
        }
      >
        <FormSteps steps={UPLOAD_STEPS} current={uploadResult ? 2 : uploadRows.length > 0 ? 1 : 0} variant="track" />
        <div ref={uploadCheck.formRef} className="space-y-4">
          {!uploadResult && (
            <>
              <div className="bg-blue-50 border border-blue-100 rounded-xl p-4 text-sm text-blue-800">
                <p className="font-medium mb-1">How it works</p>
                <p className="text-blue-700">
                  Upload an Excel or CSV file with a <span className="font-mono text-xs">Code</span> and a{' '}
                  <span className="font-mono text-xs">Name</span> column. <span className="font-mono text-xs">City</span>,{' '}
                  <span className="font-mono text-xs">Province</span> and <span className="font-mono text-xs">Has store</span> (Yes or No)
                  are optional. A code already here has its name brought up to date; a new code is added. Sites left out of
                  the file are not changed or removed. A new site holds no stock unless "Has store" says Yes.
                </p>
                <button
                  type="button"
                  onClick={downloadSiteTemplate}
                  className="mt-3 inline-flex items-center gap-1.5 text-primary font-medium hover:underline"
                >
                  <Download className="h-4 w-4" /> Download template
                </button>
              </div>

              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleUploadFile}
                  className="hidden"
                  id="site-upload-file"
                />
                <label
                  htmlFor="site-upload-file"
                  className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-gray-300 rounded-xl py-8 cursor-pointer hover:border-primary hover:bg-primary/5 transition-colors"
                >
                  <FileSpreadsheet className="h-8 w-8 text-gray-400" />
                  <span className="text-sm font-medium text-gray-700">
                    {uploadFileName || 'Click to choose an Excel or CSV file'}
                  </span>
                  <span className="text-xs text-gray-400">.xlsx, .xls or .csv</span>
                </label>
              </div>

              {uploadProblem && (
                <p className="text-sm text-red-600 flex items-center gap-1.5">
                  <XCircle className="h-4 w-4 shrink-0" /> {uploadProblem}
                </p>
              )}

              {uploadProblems.length > 0 && (
                <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                  <p className="font-medium">
                    Fix {uploadProblems.length === 1 ? 'this' : `these ${uploadProblems.length} problems`} in the spreadsheet, then choose it again
                  </p>
                  <ul className="mt-1 max-h-40 overflow-y-auto space-y-0.5">
                    {uploadProblems.map((problem) => (
                      <li key={problem.field}>
                        {problem.label ? `${problem.label}: ` : ''}
                        {problem.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {uploadRows.length > 0 && (
                <div>
                  <p className="text-sm font-medium text-gray-700 mb-2">
                    Preview: {uploadRows.length} site{uploadRows.length > 1 ? 's' : ''},{' '}
                    {uploadRows.filter((r) => !knownCodes.has(r.code)).length} new
                  </p>
                  <div className="overflow-x-auto max-h-72 overflow-y-auto">
                    <table className="w-full text-sm border-collapse">
                      <thead className="sticky top-0">
                        <tr>
                          <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Code</th>
                          <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Name</th>
                          <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">City</th>
                          <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Has store</th>
                          <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">On upload</th>
                        </tr>
                      </thead>
                      <tbody>
                        {uploadRows.slice(0, 100).map((r, i) => (
                          <tr
                            key={i}
                            className={
                              uploadRowsWithProblems.has(i)
                                ? 'bg-red-50 text-red-700'
                                : 'odd:bg-white even:bg-primary/[0.035] hover:bg-primary/[0.07] transition-colors'
                            }
                          >
                            <td className="py-2 px-3 border-b border-gray-100 font-mono text-xs">{r.code || '—'}</td>
                            <td className="py-2 px-3 border-b border-gray-100 text-gray-900">{r.name || '—'}</td>
                            <td className="py-2 px-3 border-b border-gray-100 text-gray-500">{r.city || '—'}</td>
                            <td className="py-2 px-3 border-b border-gray-100 text-gray-500">{r.hasStore || '—'}</td>
                            <td className="py-2 px-3 border-b border-gray-100 text-gray-500">
                              {knownCodes.has(r.code) ? 'Update' : 'Add'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {uploadRows.length > 100 && (
                    <p className="text-xs text-gray-400 mt-1">Showing the first 100 of {uploadRows.length} sites.</p>
                  )}
                </div>
              )}
            </>
          )}

          {uploadResult && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-green-50 rounded-xl p-3 text-center">
                  <p className="text-2xl font-bold text-green-600">{uploadResult.summary?.created || 0}</p>
                  <p className="text-xs text-gray-500">Added</p>
                </div>
                <div className="bg-blue-50 rounded-xl p-3 text-center">
                  <p className="text-2xl font-bold text-blue-600">{uploadResult.summary?.updated || 0}</p>
                  <p className="text-xs text-gray-500">Updated</p>
                </div>
                <div className="bg-gray-50 rounded-xl p-3 text-center">
                  <p className="text-2xl font-bold text-gray-600">{uploadResult.summary?.unchanged || 0}</p>
                  <p className="text-xs text-gray-500">Already up to date</p>
                </div>
                <div className="bg-red-50 rounded-xl p-3 text-center">
                  <p className="text-2xl font-bold text-red-600">{uploadResult.summary?.failed || 0}</p>
                  <p className="text-xs text-gray-500">Failed</p>
                </div>
              </div>
              {uploadResult.results?.some((r: any) => r.message) && (
                <div className="overflow-x-auto max-h-56 overflow-y-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead className="sticky top-0">
                      <tr>
                        <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Row</th>
                        <th className="text-left py-2 px-3 text-xs font-medium text-white uppercase tracking-wide bg-primary border-b border-primary whitespace-nowrap">Note</th>
                      </tr>
                    </thead>
                    <tbody>
                      {uploadResult.results
                        .filter((r: any) => r.message)
                        .map((r: any, i: number) => (
                          <tr key={i} className="odd:bg-white even:bg-primary/[0.035] hover:bg-primary/[0.07] transition-colors">
                            <td className="py-2 px-3 border-b border-gray-100 text-gray-700">Row {r.row}: {r.code}</td>
                            <td className={`py-2 px-3 border-b border-gray-100 ${r.status === 'failed' ? 'text-red-600' : 'text-gray-600'}`}>{r.message}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </Drawer>
    </div>
  );
}
