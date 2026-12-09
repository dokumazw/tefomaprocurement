"""Make the sample KYS PDFs that story-suppliers.mjs uploads (one page each, marked as samples).

    python -I make-kys-pdfs.py
"""
import os

import pymupdf

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'kys-pdfs')
DOCS = {
    'company_registration_cr14': 'Form CR14: Particulars of Directors',
    'registered_address_cr6': 'Form CR6: Registered Office Address',
    'tax_clearance': 'Tax Clearance Certificate (ITF 263)',
    'nssa_compliance': 'NSSA Compliance Certificate',
    'company_profile': 'Company Profile',
    'client_referral': 'Client Reference Letters',
    'audited_financials': 'Audited Financial Statements 2023 to 2025',
    'bank_reference': 'Bank Reference Letter',
    'safety_records': 'Safety Record Summary',
    'environmental_policy': 'Environmental Policy',
    'insurance': 'Certificate of Insurance',
    'disaster_preparedness': 'Business Continuity and Disaster Preparedness Plan',
}
COMPANIES = {
    'techzone': 'TechZone Hardware (Pvt) Ltd',
    'deltabyte': 'Delta Byte Computers',
    'matopos': 'Matopos Office Systems',
    'kariba': 'Kariba Cleaning Services',
}

os.makedirs(OUT, exist_ok=True)
for slug, company in COMPANIES.items():
    for doc_type, label in DOCS.items():
        doc = pymupdf.open()
        page = doc.new_page(width=595, height=842)
        page.insert_text((60, 90), company, fontsize=18, fontname='helv')
        page.insert_text((60, 125), label, fontsize=14, fontname='helv')
        page.insert_text((60, 165), 'Sample document created for a product demonstration. Not a real record.', fontsize=10, fontname='helv')
        doc.save(os.path.join(OUT, f'{slug}__{doc_type}.pdf'))
print(f'{len(os.listdir(OUT))} sample PDFs in {OUT}')
