import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  admins,
  bacAbstracts,
  inventoryItems,
  purchaseOrders,
  receivingReports,
  requisitions,
  systemKv,
  users,
} from '../db/schema.ts';

const SAMPLE_SEED_MARKER_COL = 'system';
const SAMPLE_SEED_MARKER_DOC = 'sample_workflow_seed_v1';

export interface SampleSeedActor {
  uid: string;
  email: string;
  fullName?: string;
  department?: string;
}

const SAMPLE_REQ_IDS = [
  'req_sample_s01',
  'req_sample_s02',
  'req_sample_s03',
  'req_sample_s04',
];

const SAMPLE_AOC_IDS = ['aoc_sample_s03', 'aoc_sample_s04'];
const SAMPLE_PO_IDS = ['po_sample_s04'];

function makeSampleSvgSignature(initials: string): string {
  const safe = String(initials || 'OK')
    .replace(/[^A-Za-z.\s]/g, '')
    .slice(0, 12);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="64" viewBox="0 0 220 64"><path d="M18 46 C42 12, 68 58, 96 28 C118 8, 146 54, 178 24 C190 14, 198 30, 206 20" fill="none" stroke="#1e293b" stroke-width="2.6" stroke-linecap="round"/><text x="110" y="57" font-family="Georgia,serif" font-style="italic" font-size="11" fill="#334155" text-anchor="middle">${safe}</text></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

function fmtDateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function fmtDisplayTs(d: Date): string {
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function emptySlot(roleLabel: string) {
  return {
    name: '',
    role_label: roleLabel,
    signature_data_url: '',
    signed_at: '',
    status: 'pending',
  };
}

function signedSlot(name: string, roleLabel: string, when: Date, initials: string) {
  return {
    name,
    role_label: roleLabel,
    signature_data_url: makeSampleSvgSignature(initials),
    signed_at: fmtDisplayTs(when),
    status: 'signed',
  };
}

export async function seedSampleWorkflowForAdmin(actor: SampleSeedActor) {
  const now = Date.now();
  const h = (hoursAgo: number) => new Date(now - hoursAgo * 3600000);
  const reqName = (actor.fullName || actor.email.split('@')[0] || 'System Administrator').trim();
  const reqDept = (actor.department || 'FSD (FINANCE SERVICES DEPARTMENT)').trim();
  const ownerUid = actor.uid;
  const reqEmail = actor.email.toLowerCase();

  // Ensure matching stock items exist for Warehouse Branch A (In Stock -> Issue RIS / return to bodega)
  const stockUpdates = [
    {
      docId: 'leyeco_inv_led_bulb',
      description: 'LED Bulb / Floodlight',
      unit: 'pc',
      category: 'Electrical, Metering & Line Hardware',
      qtyOnHand: 25,
      reorderPoint: 5,
    },
    {
      docId: 'leyeco_inv_elec_tape',
      description: 'Electrical Tape',
      unit: 'roll',
      category: 'Electrical, Metering & Line Hardware',
      qtyOnHand: 20,
      reorderPoint: 15,
    },
  ];
  for (const inv of stockUpdates) {
    const existing = await db
      .select()
      .from(inventoryItems)
      .where(eq(inventoryItems.docId, inv.docId))
      .limit(1);
    const prevPayload = (existing[0]?.payload as Record<string, unknown>) || {};
    const nextQty = Math.max(Number(prevPayload.qtyOnHand || 0), inv.qtyOnHand);
    const nextPayload = {
      ...prevPayload,
      description: String(prevPayload.description || inv.description),
      unit: String(prevPayload.unit || inv.unit),
      category: String(prevPayload.category || inv.category),
      qtyOnHand: nextQty,
      reorderPoint: Number(prevPayload.reorderPoint || inv.reorderPoint),
      updatedAt: new Date().toISOString(),
      createdAt: String(prevPayload.createdAt || new Date().toISOString()),
    };
    await db
      .insert(inventoryItems)
      .values({ docId: inv.docId, payload: nextPayload })
      .onConflictDoUpdate({
        target: inventoryItems.docId,
        set: { payload: nextPayload, updatedAt: new Date() },
      });
  }

  // 1. Sample S01 — Stage 1: Pending Dept Head (tests Aging Alert >24h + full approval flow from Requestor)
  const s01Filed = h(29);
  const s01Payload: Record<string, unknown> = {
    reqId: 'req_sample_s01',
    numericId: 990001,
    rfControlNo: 'RF-2026-S01',
    date: fmtDateOnly(s01Filed),
    department: reqDept,
    requestor: reqName,
    requestor_email: reqEmail,
    ownerUid,
    purpose: '[SAMPLE] Quarterly office supplies replenishment (start-to-finish flow test).',
    currentStage: 'Department Head',
    status: 'Pending Approval',
    submittedByRole: 'Requestor',
    isSampleTest: true,
    items: [
      { qty: 10, unit: 'ream', description: 'Bond Paper A4 (70gsm / 80gsm)', warehouse_inventory: '', balance_for_purchase: '', est_unit_cost: 245, remarks: 'Sample PR item' },
      { qty: 4, unit: 'box', description: 'Ballpen Black', warehouse_inventory: '', balance_for_purchase: '', est_unit_cost: 180, remarks: 'Admin/FSD use' },
    ],
    signatories: {
      requested_by: signedSlot(reqName, 'Name & Signature', s01Filed, 'REQ'),
      recommending_approval: emptySlot('Section Head/ Div. Head/Department Head'),
      inventory_checked: emptySlot('Warehouse Head'),
      budget_approved: emptySlot('Acctg. Div. Supervisor/Budget Officer'),
      checked_by: emptySlot('Internal Auditor'),
      approved_by: emptySlot('General Manager'),
    },
    approvalHistory: [
      {
        approverName: reqName,
        role: 'Requestor',
        slotKey: 'requested_by',
        action: 'Submitted',
        remarks: '[SAMPLE] Filed to test full approval flow from Dept Head to Receiving/Bodega.',
        timestamp: fmtDisplayTs(s01Filed),
        signatureDataUrl: makeSampleSvgSignature('REQ'),
      },
    ],
    createdAt: s01Filed.toISOString(),
    updatedAt: s01Filed.toISOString(),
  };

  // 2. Sample S02 — Stage 2: Pending Stock Check (Warehouse Head -> Issue RIS / Return to Bodega)
  const s02Filed = h(16);
  const s02Dept = h(14);
  const s02Payload: Record<string, unknown> = {
    reqId: 'req_sample_s02',
    numericId: 990002,
    rfControlNo: 'RF-2026-S02',
    date: fmtDateOnly(s02Filed),
    department: reqDept,
    requestor: reqName,
    requestor_email: reqEmail,
    ownerUid,
    purpose: '[SAMPLE] In-stock warehouse items for RIS issuance & bodega stock release test.',
    currentStage: 'Warehouse Section Head',
    status: 'Pending Stock Check',
    submittedByRole: 'Requestor',
    isSampleTest: true,
    items: [
      { qty: 5, unit: 'pc', description: 'LED Bulb / Floodlight', warehouse_inventory: '25', balance_for_purchase: '0', est_unit_cost: 320, remarks: 'Available in bodega' },
      { qty: 3, unit: 'roll', description: 'Electrical Tape', warehouse_inventory: '20', balance_for_purchase: '0', est_unit_cost: 65, remarks: 'Available in bodega' },
    ],
    signatories: {
      requested_by: signedSlot(reqName, 'Name & Signature', s02Filed, 'REQ'),
      recommending_approval: signedSlot('Maria Santos', 'Department Head', s02Dept, 'M. Santos'),
      inventory_checked: emptySlot('Warehouse Head'),
      budget_approved: emptySlot('Acctg. Div. Supervisor/Budget Officer'),
      checked_by: emptySlot('Internal Auditor'),
      approved_by: emptySlot('General Manager'),
    },
    approvalHistory: [
      {
        approverName: reqName,
        role: 'Requestor',
        slotKey: 'requested_by',
        action: 'Submitted',
        remarks: '[SAMPLE] Electrical lighting supplies.',
        timestamp: fmtDisplayTs(s02Filed),
        signatureDataUrl: makeSampleSvgSignature('REQ'),
      },
      {
        approverName: 'Maria Santos',
        role: 'Department Head',
        slotKey: 'recommending_approval',
        action: 'Approved',
        remarks: 'Recommended for Warehouse stock verification and RIS issuance.',
        timestamp: fmtDisplayTs(s02Dept),
        signatureDataUrl: makeSampleSvgSignature('M. Santos'),
      },
    ],
    createdAt: s02Filed.toISOString(),
    updatedAt: s02Dept.toISOString(),
  };

  // 3. Sample S03 — Stage 3: Ready for BAC Canvassing / Abstract / PO (all 6 signatures done!)
  const s03T0 = h(32);
  const s03T1 = h(30.5);
  const s03T2 = h(28.75);
  const s03T3 = h(26.5);
  const s03T4 = h(24.75);
  const s03T5 = h(23);
  const s03Payload: Record<string, unknown> = {
    reqId: 'req_sample_s03',
    numericId: 990003,
    rfControlNo: 'RF-2026-S03',
    date: fmtDateOnly(s03T0),
    department: reqDept,
    requestor: reqName,
    requestor_email: reqEmail,
    ownerUid,
    purpose: '[SAMPLE] Laser toner & printer ink procurement (ready for BAC Abstract & PO).',
    currentStage: 'BAC Canvassing',
    status: 'For BAC Canvassing',
    stock_result: 'out_of_stock',
    stock_branch: 'Branch B (Out of Stock)',
    submittedByRole: 'Requestor',
    isSampleTest: true,
    items: [
      { qty: 2, unit: 'pc', description: 'Laser Toner Cartridge', warehouse_inventory: '0', balance_for_purchase: '2', est_unit_cost: 3450, remarks: 'Out of stock' },
      { qty: 4, unit: 'bottle', description: 'Printer Ink Bottle (Black)', warehouse_inventory: '0', balance_for_purchase: '4', est_unit_cost: 420, remarks: 'Out of stock' },
    ],
    signatories: {
      requested_by: signedSlot(reqName, 'Name & Signature', s03T0, 'REQ'),
      recommending_approval: signedSlot('Maria Santos', 'Department Head', s03T1, 'M. Santos'),
      inventory_checked: signedSlot('Carlos Reyes', 'Warehouse Head', s03T2, 'C. Reyes'),
      budget_approved: signedSlot('Elena Cruz', 'Budget Officer', s03T3, 'E. Cruz'),
      checked_by: signedSlot('Ramon Lim', 'Internal Auditor', s03T4, 'R. Lim'),
      approved_by: signedSlot('Engr. Victor Tan', 'General Manager', s03T5, 'V. Tan'),
    },
    approvalHistory: [
      { approverName: reqName, role: 'Requestor', slotKey: 'requested_by', action: 'Submitted', remarks: '[SAMPLE] Out-of-stock IT consumables.', timestamp: fmtDisplayTs(s03T0), signatureDataUrl: makeSampleSvgSignature('REQ') },
      { approverName: 'Maria Santos', role: 'Department Head', slotKey: 'recommending_approval', action: 'Approved', remarks: 'Endorsed for warehouse verification.', timestamp: fmtDisplayTs(s03T1), signatureDataUrl: makeSampleSvgSignature('M. Santos') },
      { approverName: 'Carlos Reyes', role: 'Warehouse Section Head', slotKey: 'inventory_checked', action: 'Approved', remarks: 'Zero stock on hand. Routed for purchase.', timestamp: fmtDisplayTs(s03T2), signatureDataUrl: makeSampleSvgSignature('C. Reyes') },
      { approverName: 'Elena Cruz', role: 'Budget Officer', slotKey: 'budget_approved', action: 'Approved', remarks: 'Funds verified and reserved.', timestamp: fmtDisplayTs(s03T3), signatureDataUrl: makeSampleSvgSignature('E. Cruz') },
      { approverName: 'Ramon Lim', role: 'Auditor', slotKey: 'checked_by', action: 'Approved', remarks: 'Pre-audit cleared.', timestamp: fmtDisplayTs(s03T4), signatureDataUrl: makeSampleSvgSignature('R. Lim') },
      { approverName: 'Engr. Victor Tan', role: 'General Manager', slotKey: 'approved_by', action: 'Final Approved', remarks: 'Approved for BAC canvassing & RFQ.', timestamp: fmtDisplayTs(s03T5), signatureDataUrl: makeSampleSvgSignature('V. Tan') },
    ],
    createdAt: s03T0.toISOString(),
    updatedAt: s03T5.toISOString(),
  };

  // 4. Sample S04 — Stage 4: PO Issued ("For Delivery") -> Ready for Warehouse Digital RR & Bodega!
  const s04T0 = h(48);
  const s04T1 = h(46);
  const s04T2 = h(43.5);
  const s04T3 = h(40);
  const s04T4 = h(38);
  const s04T5 = h(35);
  const s04Po = h(20);
  const s04Payload: Record<string, unknown> = {
    reqId: 'req_sample_s04',
    numericId: 990004,
    rfControlNo: 'RF-2026-S04',
    date: fmtDateOnly(s04T0),
    department: reqDept,
    requestor: reqName,
    requestor_email: reqEmail,
    ownerUid,
    purpose: '[SAMPLE] Safety PPE delivery — ready for Warehouse Receiving Report (RR) & bodega intake.',
    currentStage: 'PO & Receiving',
    status: 'Approved',
    stock_result: 'out_of_stock',
    stock_branch: 'Branch B (Out of Stock)',
    submittedByRole: 'Requestor',
    isSampleTest: true,
    items: [
      { qty: 2, unit: 'pc', description: 'Safety Helmet (Hard Hat)', warehouse_inventory: '0', balance_for_purchase: '2', est_unit_cost: 650, remarks: 'For field crew' },
      { qty: 4, unit: 'pair', description: 'Insulated Rubber Gloves', warehouse_inventory: '0', balance_for_purchase: '4', est_unit_cost: 1250, remarks: 'Class 2 dielectric' },
    ],
    signatories: {
      requested_by: signedSlot(reqName, 'Name & Signature', s04T0, 'REQ'),
      recommending_approval: signedSlot('Maria Santos', 'Department Head', s04T1, 'M. Santos'),
      inventory_checked: signedSlot('Carlos Reyes', 'Warehouse Head', s04T2, 'C. Reyes'),
      budget_approved: signedSlot('Elena Cruz', 'Budget Officer', s04T3, 'E. Cruz'),
      checked_by: signedSlot('Ramon Lim', 'Internal Auditor', s04T4, 'R. Lim'),
      approved_by: signedSlot('Engr. Victor Tan', 'General Manager', s04T5, 'V. Tan'),
    },
    approvalHistory: [
      { approverName: reqName, role: 'Requestor', slotKey: 'requested_by', action: 'Submitted', remarks: '[SAMPLE] Safety PPE replenishment.', timestamp: fmtDisplayTs(s04T0), signatureDataUrl: makeSampleSvgSignature('REQ') },
      { approverName: 'Maria Santos', role: 'Department Head', slotKey: 'recommending_approval', action: 'Approved', remarks: 'Urgent PPE requirement.', timestamp: fmtDisplayTs(s04T1), signatureDataUrl: makeSampleSvgSignature('M. Santos') },
      { approverName: 'Carlos Reyes', role: 'Warehouse Section Head', slotKey: 'inventory_checked', action: 'Approved', remarks: 'Out of stock in bodega. Endorsed for PO.', timestamp: fmtDisplayTs(s04T2), signatureDataUrl: makeSampleSvgSignature('C. Reyes') },
      { approverName: 'Elena Cruz', role: 'Budget Officer', slotKey: 'budget_approved', action: 'Approved', remarks: 'Budget allocated.', timestamp: fmtDisplayTs(s04T3), signatureDataUrl: makeSampleSvgSignature('E. Cruz') },
      { approverName: 'Ramon Lim', role: 'Auditor', slotKey: 'checked_by', action: 'Approved', remarks: 'Verified compliant.', timestamp: fmtDisplayTs(s04T4), signatureDataUrl: makeSampleSvgSignature('R. Lim') },
      { approverName: 'Engr. Victor Tan', role: 'General Manager', slotKey: 'approved_by', action: 'Final Approved', remarks: 'Approved for BAC award & PO issuance.', timestamp: fmtDisplayTs(s04T5), signatureDataUrl: makeSampleSvgSignature('V. Tan') },
    ],
    createdAt: s04T0.toISOString(),
    updatedAt: s04Po.toISOString(),
  };

  const reqSeeds = [
    { reqId: 'req_sample_s01', numericId: 990001, rfControlNo: 'RF-2026-S01', status: 'Pending Approval', currentStage: 'Department Head', payload: s01Payload },
    { reqId: 'req_sample_s02', numericId: 990002, rfControlNo: 'RF-2026-S02', status: 'Pending Stock Check', currentStage: 'Warehouse Section Head', payload: s02Payload },
    { reqId: 'req_sample_s03', numericId: 990003, rfControlNo: 'RF-2026-S03', status: 'For BAC Canvassing', currentStage: 'BAC Canvassing', payload: s03Payload },
    { reqId: 'req_sample_s04', numericId: 990004, rfControlNo: 'RF-2026-S04', status: 'Approved', currentStage: 'PO & Receiving', payload: s04Payload },
  ];

  for (const r of reqSeeds) {
    await db
      .insert(requisitions)
      .values({
        reqId: r.reqId,
        numericId: r.numericId,
        rfControlNo: r.rfControlNo,
        ownerUid,
        requestorEmail: reqEmail,
        department: reqDept,
        status: r.status,
        currentStage: r.currentStage,
        payload: r.payload,
      })
      .onConflictDoUpdate({
        target: requisitions.reqId,
        set: {
          ownerUid,
          requestorEmail: reqEmail,
          department: reqDept,
          status: r.status,
          currentStage: r.currentStage,
          payload: r.payload,
          updatedAt: new Date(),
        },
      });
  }

  // Linked BAC Abstracts for S03 (drafting) and S04 (finalized/awarded)
  const aocS03Payload: Record<string, unknown> = {
    reqNo: 'RF-2026-S03',
    reqId: 990003,
    abstractNo: 'ABC-2026-S03',
    canvassProposalNo: 'CP-2026-S03',
    department: reqDept,
    requestor: reqName,
    purpose: s03Payload.purpose,
    status: 'Drafting AOC',
    requiredSignatures: 4,
    isSampleTest: true,
    suppliers: [
      { id: 9101, name: 'Leyte Office Hub Corp.', contact: '0917-555-0101', terms: 'Net 30' },
      { id: 9102, name: 'Tacloban Tech Supply Inc.', contact: '0918-555-0202', terms: 'Net 15' },
    ],
    quotations: [
      { id: 9201, itemIndex: 0, itemDesc: 'Laser Toner Cartridge', qty: 2, unit: 'pc', supplier: 'Leyte Office Hub Corp.', brand: 'HP Original', unitPrice: 3350, terms: 'Net 30', isWinner: true },
      { id: 9202, itemIndex: 0, itemDesc: 'Laser Toner Cartridge', qty: 2, unit: 'pc', supplier: 'Tacloban Tech Supply Inc.', brand: 'Compatible', unitPrice: 3550, terms: 'Net 15', isWinner: false },
      { id: 9203, itemIndex: 1, itemDesc: 'Printer Ink Bottle (Black)', qty: 4, unit: 'bottle', supplier: 'Leyte Office Hub Corp.', brand: 'Epson 003', unitPrice: 395, terms: 'Net 30', isWinner: true },
    ],
    signatures: [],
    updatedAt: fmtDisplayTs(s03T5),
  };

  const aocS04Payload: Record<string, unknown> = {
    reqNo: 'RF-2026-S04',
    reqId: 990004,
    abstractNo: 'ABC-2026-S04',
    canvassProposalNo: 'CP-2026-S04',
    department: reqDept,
    requestor: reqName,
    purpose: s04Payload.purpose,
    status: 'Finalized / Ready for Procurement (PO)',
    requiredSignatures: 4,
    isSampleTest: true,
    suppliers: [
      { id: 9103, name: 'Visayas Industrial Safety Supply', contact: '0917-555-0303', terms: 'Net 30' },
    ],
    quotations: [
      { id: 9204, itemIndex: 0, itemDesc: 'Safety Helmet (Hard Hat)', qty: 2, unit: 'pc', supplier: 'Visayas Industrial Safety Supply', brand: '3M SecureFit', unitPrice: 620, terms: 'Net 30', isWinner: true },
      { id: 9205, itemIndex: 1, itemDesc: 'Insulated Rubber Gloves', qty: 4, unit: 'pair', supplier: 'Visayas Industrial Safety Supply', brand: 'Novax Class 2', unitPrice: 1180, terms: 'Net 30', isWinner: true },
    ],
    signatures: [
      { roleKey: 'BAC Chairman', slotRole: 'BAC Chairman', signerName: 'Engr. Pedro Dela Cruz', signedAt: fmtDisplayTs(h(26)), signatureDataUrl: makeSampleSvgSignature('P. Dela Cruz') },
      { roleKey: 'BAC Secretariat', slotRole: 'BAC Secretariat', signerName: 'Ana Villanueva', signedAt: fmtDisplayTs(h(25)), signatureDataUrl: makeSampleSvgSignature('A. Villanueva') },
    ],
    finalizedAt: fmtDisplayTs(h(25)),
    updatedAt: fmtDisplayTs(h(25)),
  };

  await db
    .insert(bacAbstracts)
    .values({
      docId: 'aoc_sample_s03',
      collectionKind: 'bac_abstracts',
      reqNo: 'RF-2026-S03',
      status: 'Drafting AOC',
      payload: aocS03Payload,
    })
    .onConflictDoUpdate({
      target: bacAbstracts.docId,
      set: { status: 'Drafting AOC', payload: aocS03Payload, updatedAt: new Date() },
    });

  await db
    .insert(bacAbstracts)
    .values({
      docId: 'aoc_sample_s04',
      collectionKind: 'bac_abstracts',
      reqNo: 'RF-2026-S04',
      status: 'Finalized / Ready for Procurement (PO)',
      payload: aocS04Payload,
    })
    .onConflictDoUpdate({
      target: bacAbstracts.docId,
      set: { status: 'Finalized / Ready for Procurement (PO)', payload: aocS04Payload, updatedAt: new Date() },
    });

  // Linked Purchase Order for S04 — status: "For Delivery" so Warehouse Digital RR picks it up immediately!
  const poS04Payload: Record<string, unknown> = {
    poId: 'po_sample_s04',
    numericId: 990004,
    poNo: 'PO-2026-S04',
    reqNo: 'RF-2026-S04',
    rfNo: 'RF-2026-S04',
    prId: 'req_sample_s04',
    reqId: 990004,
    ownerUid,
    reqOwnerUid: ownerUid,
    supplier: 'Visayas Industrial Safety Supply',
    supplierName: 'Visayas Industrial Safety Supply',
    supplierEmail: 'sales@visayassafety.example',
    conforme: 'VISAYAS INDUSTRIAL SAFETY SUPPLY',
    date: fmtDateOnly(s04Po),
    sourceOfFund: 'General Fund',
    deliveryPlace: 'LEYECO III Main Warehouse (Bodega)',
    department: reqDept,
    purpose: s04Payload.purpose,
    status: 'For Delivery',
    grandTotal: 5960,
    isSampleTest: true,
    items: [
      { description: 'Safety Helmet (Hard Hat)', qty: 2, unit: 'pc', unitPrice: 620, total: 1240 },
      { description: 'Insulated Rubber Gloves', qty: 4, unit: 'pair', unitPrice: 1180, total: 4720 },
    ],
    gmSignerName: 'Engr. Victor Tan',
    gmSignedAt: fmtDisplayTs(s04Po),
    gmSignatureDataUrl: makeSampleSvgSignature('V. Tan'),
    preparedByName: reqName,
    preparedBySignature: makeSampleSvgSignature('REQ'),
    preparedBySignedAt: fmtDisplayTs(s04Po),
    createdAt: s04Po.toISOString(),
    updatedAt: s04Po.toISOString(),
  };

  await db
    .insert(purchaseOrders)
    .values({
      docId: 'po_sample_s04',
      numericId: 990004,
      reqNo: 'RF-2026-S04',
      prId: 'req_sample_s04',
      status: 'For Delivery',
      payload: poS04Payload,
    })
    .onConflictDoUpdate({
      target: purchaseOrders.docId,
      set: {
        status: 'For Delivery',
        payload: poS04Payload,
        updatedAt: new Date(),
      },
    });

  await db
    .insert(systemKv)
    .values({
      collectionName: SAMPLE_SEED_MARKER_COL,
      docId: SAMPLE_SEED_MARKER_DOC,
      data: {
        status: 'seeded',
        seededAt: new Date().toISOString(),
        ownerUid,
        email: reqEmail,
      },
    })
    .onConflictDoUpdate({
      target: [systemKv.collectionName, systemKv.docId],
      set: {
        data: {
          status: 'seeded',
          seededAt: new Date().toISOString(),
          ownerUid,
          email: reqEmail,
        },
        updatedAt: new Date(),
      },
    });

  return {
    ok: true,
    seeded: ['RF-2026-S01', 'RF-2026-S02', 'RF-2026-S03', 'RF-2026-S04'],
    poNo: 'PO-2026-S04',
    count: 4,
  };
}

export async function clearSampleWorkflowData() {
  await db.delete(receivingReports).where(eq(receivingReports.poId, 'po_sample_s04'));
  await db.delete(purchaseOrders).where(inArray(purchaseOrders.docId, SAMPLE_PO_IDS));
  await db.delete(bacAbstracts).where(inArray(bacAbstracts.docId, SAMPLE_AOC_IDS));
  await db.delete(requisitions).where(inArray(requisitions.reqId, SAMPLE_REQ_IDS));
  await db
    .insert(systemKv)
    .values({
      collectionName: SAMPLE_SEED_MARKER_COL,
      docId: SAMPLE_SEED_MARKER_DOC,
      data: { status: 'cleared', clearedAt: new Date().toISOString() },
    })
    .onConflictDoUpdate({
      target: [systemKv.collectionName, systemKv.docId],
      set: {
        data: { status: 'cleared', clearedAt: new Date().toISOString() },
        updatedAt: new Date(),
      },
    });
  return { ok: true, removedCount: SAMPLE_REQ_IDS.length };
}

export async function ensureSampleWorkflowSeeded(): Promise<void> {
  try {
    const markerRows = await db
      .select()
      .from(systemKv)
      .where(
        and(
          eq(systemKv.collectionName, SAMPLE_SEED_MARKER_COL),
          eq(systemKv.docId, SAMPLE_SEED_MARKER_DOC)
        )
      )
      .limit(1);
    const markerStatus = String(
      (markerRows[0]?.data as Record<string, unknown> | undefined)?.status || ''
    ).toLowerCase();
    if (markerStatus === 'seeded' || markerStatus === 'cleared') {
      return;
    }

    // Locate the real Admin account so sample PRs appear under Admin's Requestor role too
    const adminRows = await db.select().from(admins).limit(1);
    let adminUser: typeof users.$inferSelect | undefined;
    if (adminRows[0]?.uid) {
      const byUid = await db.select().from(users).where(eq(users.uid, adminRows[0].uid)).limit(1);
      adminUser = byUid[0];
    }
    if (!adminUser) {
      const allUsers = await db.select().from(users);
      adminUser =
        allUsers.find((u) => {
          const r = String(u.role || '').toLowerCase();
          const sr = String(u.secondaryRole || '').toLowerCase();
          return r === 'admin' || r === 'super admin' || sr === 'admin';
        }) || allUsers[0];
    }
    if (!adminUser) {
      return;
    }

    const res = await seedSampleWorkflowForAdmin({
      uid: adminUser.uid,
      email: adminUser.email,
      fullName: adminUser.fullName || adminUser.email.split('@')[0] || 'System Administrator',
      department: adminUser.department || 'FSD (FINANCE SERVICES DEPARTMENT)',
    });
    console.log(
      `Seeded ${res.count} sample workflow requisitions (${res.seeded.join(', ')}) for ${adminUser.email}`
    );
  } catch (err) {
    console.warn('Sample workflow auto-seed skipped:', (err as Error)?.message || err);
  }
}
