// Development only. Fills the ACME demo unit with fictional master data, by running the
// repo's own seed-demo with an extra "showcase" profile added in memory (the repo is
// not changed). Every name here is invented for the manual and the sales deck.
import { pathToFileURL, fileURLToPath } from 'node:url';
// The repo's api folder, four levels up from docs/USER MANUAL/source/demo.
const API_DIR = fileURLToPath(new URL('../../../../api/', import.meta.url)).replace(/\\/g, '/');

process.argv.push('--sbu', 'ACME', '--profile', 'showcase');

const { PROFILES } = await import(pathToFileURL(API_DIR + 'src/scripts/demoProfiles.ts').href);

export const SHOWCASE = {
  label: 'showcase (Acme Industrial, fictional)',
  storeSite: 'YARD',
  sites: [
    { code: 'HQ', name: 'Head Office' },
    { code: 'YARD', name: 'Main Yard & Stores' },
    { code: 'NORTON', name: 'Norton Factory' }
  ],
  departments: [
    { name: 'Procurement', code: 'PROC', description: 'Procurement & Supply Chain' },
    { name: 'ICT', code: 'ICT', description: 'Information & Communication Technology' },
    { name: 'Operations', code: 'OPS', description: 'Production & Operations' },
    { name: 'Maintenance', code: 'MNT', description: 'Plant & Equipment Maintenance' },
    { name: 'SHEQ', code: 'SHEQ', description: 'Safety, Health, Environment & Quality' },
    { name: 'Finance', code: 'FIN', description: 'Finance & Accounts' },
    { name: 'Stores', code: 'STORES', description: 'Stores & Inventory' }
  ],
  staff: [
    { slug: 'ruvimbo.marufu', first: 'Ruvimbo', last: 'Marufu', role: 'admin', dept: null, title: 'Administrator' },
    { slug: 'brian.mutasa', first: 'Brian', last: 'Mutasa', role: 'procurement_officer', dept: 'Procurement', title: 'Procurement officer' },
    { slug: 'pamela.sibanda', first: 'Pamela', last: 'Sibanda', role: 'department_head', dept: 'Procurement', title: 'Head of Procurement' },
    { slug: 'ian.ngwenya', first: 'Ian', last: 'Ngwenya', role: 'department_head', dept: 'ICT', title: 'Head of ICT' },
    { slug: 'olivia.dube', first: 'Olivia', last: 'Dube', role: 'department_head', dept: 'Operations', title: 'Head of Operations' },
    { slug: 'kuda.mapfumo', first: 'Kuda', last: 'Mapfumo', role: 'department_head', dept: 'Maintenance', title: 'Maintenance Manager' },
    { slug: 'grace.nyathi', first: 'Grace', last: 'Nyathi', role: 'department_head', dept: 'Stores', title: 'Head of Stores' },
    { slug: 'farai.mhlanga', first: 'Farai', last: 'Mhlanga', role: 'finance', dept: 'Finance', title: 'Finance manager' },
    { slug: 'chipo.banda', first: 'Chipo', last: 'Banda', role: 'coo', dept: null, title: 'Chief Operating Officer' },
    { slug: 'simba.ndlovu', first: 'Simba', last: 'Ndlovu', role: 'stores_officer', dept: 'Stores', title: 'Stores officer' },
    { slug: 'rudo.moyo', first: 'Rudo', last: 'Moyo', role: 'end_user', dept: 'ICT', title: 'ICT technician' },
    { slug: 'tendai.chikore', first: 'Tendai', last: 'Chikore', role: 'end_user', dept: 'Operations', title: 'Production supervisor' }
  ],
  suppliers: [
    // Three computer suppliers, so an ICT hardware RFQ is a real three-way contest.
    { company: 'TechZone Hardware (Pvt) Ltd', slug: 'techzone', reg: 'ACME-DEMO-001', cats: ['ICT-HW'], city: 'Harare' },
    { company: 'Delta Byte Computers', slug: 'deltabyte', reg: 'ACME-DEMO-002', cats: ['ICT-HW', 'ICT-MAINT'], city: 'Harare' },
    { company: 'Matopos Office Systems', slug: 'matopos', reg: 'ACME-DEMO-003', cats: ['ICT-HW', 'OFF-STAT'], city: 'Bulawayo' },
    { company: 'NetLink Telecom', slug: 'netlink', reg: 'ACME-DEMO-004', cats: ['ICT-TELECOM'], city: 'Harare' },
    { company: 'SafeGuard Safety Equipment', slug: 'safeguard', reg: 'ACME-DEMO-005', cats: ['SEC-PROTECT'], city: 'Harare' },
    { company: 'Highveld Fuels & Lubricants', slug: 'highveld', reg: 'ACME-DEMO-006', cats: ['CHEM-FUEL', 'CHEM-LUB'], city: 'Harare' },
    { company: 'Granite Ridge Engineering', slug: 'graniteridge', reg: 'ACME-DEMO-007', cats: ['IND-MAINT', 'IND-TOOLS'], city: 'Gweru' },
    { company: 'Mazowe Office Supplies', slug: 'mazowe', reg: 'ACME-DEMO-008', cats: ['OFF-STAT', 'OFF-FURN'], city: 'Harare' }
  ],
  items: [
    { code: 'IT-LAP-001', name: 'Business laptop, 16GB RAM', cat: 'ICT Hardware', unit: 'each', cost: 980, qty: 12 },
    { code: 'IT-MON-002', name: 'Monitor, 24 inch', cat: 'ICT Hardware', unit: 'each', cost: 185, qty: 20 },
    { code: 'IT-PRN-003', name: 'Laser printer, mono', cat: 'ICT Hardware', unit: 'each', cost: 420, qty: 3 },
    { code: 'IT-TON-004', name: 'Toner cartridge, black', cat: 'ICT Hardware', unit: 'each', cost: 95, qty: 5 },
    { code: 'PPE-HLM-010', name: 'Safety helmet', cat: 'Protective Clothing', unit: 'each', cost: 18, qty: 140 },
    { code: 'PPE-VST-011', name: 'Hi-vis vest', cat: 'Protective Clothing', unit: 'each', cost: 12, qty: 85 },
    { code: 'PPE-BTS-012', name: 'Safety boots, steel toe', cat: 'Protective Clothing', unit: 'pair', cost: 46, qty: 9 },
    { code: 'PPE-GLV-013', name: 'Work gloves, leather', cat: 'Protective Clothing', unit: 'pair', cost: 6.5, qty: 120 },
    { code: 'MNT-OIL-020', name: 'Hydraulic oil, 68, 20L', cat: 'Fuels & Lubricants', unit: 'each', cost: 58, qty: 6 },
    { code: 'MNT-BRG-021', name: 'Bearing 6205, sealed', cat: 'Plant Spares', unit: 'each', cost: 7.5, qty: 40 },
    { code: 'MNT-BLT-022', name: 'V-belt, B54', cat: 'Plant Spares', unit: 'each', cost: 14, qty: 3 },
    { code: 'FUEL-DSL-030', name: 'Diesel 50ppm', cat: 'Fuels & Lubricants', unit: 'litre', cost: 1.56, qty: 4200 },
    { code: 'GN-PAP-040', name: 'A4 paper, 80gsm', cat: 'Stationery', unit: 'box', cost: 28, qty: 60 },
    { code: 'GN-CLN-041', name: 'Industrial cleaner, 5L', cat: 'Consumables', unit: 'each', cost: 15, qty: 4 }
  ]
};

PROFILES.showcase = SHOWCASE;
await import(pathToFileURL(API_DIR + 'src/scripts/seed-demo.ts').href);
