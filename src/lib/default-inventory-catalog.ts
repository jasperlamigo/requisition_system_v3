import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { inventoryItems, systemKv } from '../db/schema.ts';

export interface DefaultInventoryTemplateItem {
  docId: string;
  description: string;
  unit: string;
  category: string;
  reorderPoint: number;
}

export const DEFAULT_LEYECO_INVENTORY_CATALOG: DefaultInventoryTemplateItem[] = [
  // Office & Paper Supplies
  { docId: 'leyeco_inv_bond_a4', description: 'Bond Paper A4 (70gsm / 80gsm)', unit: 'ream', category: 'Office & Paper Supplies', reorderPoint: 10 },
  { docId: 'leyeco_inv_bond_legal', description: 'Bond Paper Legal / Long', unit: 'ream', category: 'Office & Paper Supplies', reorderPoint: 10 },
  { docId: 'leyeco_inv_bond_short', description: 'Bond Paper Short / Letter', unit: 'ream', category: 'Office & Paper Supplies', reorderPoint: 5 },
  { docId: 'leyeco_inv_ballpen_black', description: 'Ballpen Black', unit: 'box', category: 'Office & Paper Supplies', reorderPoint: 3 },
  { docId: 'leyeco_inv_ballpen_blue', description: 'Ballpen Blue', unit: 'box', category: 'Office & Paper Supplies', reorderPoint: 3 },
  { docId: 'leyeco_inv_sign_pen', description: 'Sign Pen (0.5mm Black/Blue)', unit: 'pc', category: 'Office & Paper Supplies', reorderPoint: 6 },
  { docId: 'leyeco_inv_correction_tape', description: 'Correction Tape', unit: 'pc', category: 'Office & Paper Supplies', reorderPoint: 6 },
  { docId: 'leyeco_inv_folder_long', description: 'Folder Long (White/Cream)', unit: 'pc', category: 'Office & Paper Supplies', reorderPoint: 20 },
  { docId: 'leyeco_inv_folder_expanding', description: 'Expanding Folder Long', unit: 'pc', category: 'Office & Paper Supplies', reorderPoint: 10 },
  { docId: 'leyeco_inv_envelope_long', description: 'Brown Envelope Long', unit: 'pc', category: 'Office & Paper Supplies', reorderPoint: 20 },
  { docId: 'leyeco_inv_envelope_short', description: 'Brown Envelope Short', unit: 'pc', category: 'Office & Paper Supplies', reorderPoint: 15 },
  { docId: 'leyeco_inv_stapler', description: 'Stapler Heavy Duty (#35)', unit: 'pc', category: 'Office & Paper Supplies', reorderPoint: 3 },
  { docId: 'leyeco_inv_staple_wire', description: 'Staple Wire #35', unit: 'box', category: 'Office & Paper Supplies', reorderPoint: 5 },
  { docId: 'leyeco_inv_paper_clips', description: 'Paper Clips (Vinyl Coated)', unit: 'box', category: 'Office & Paper Supplies', reorderPoint: 5 },
  { docId: 'leyeco_inv_binder_clips', description: 'Binder Clips (Assorted Sizes)', unit: 'box', category: 'Office & Paper Supplies', reorderPoint: 5 },
  { docId: 'leyeco_inv_marker_perm', description: 'Permanent Marker (Black)', unit: 'pc', category: 'Office & Paper Supplies', reorderPoint: 6 },
  { docId: 'leyeco_inv_marker_wb', description: 'Whiteboard Marker', unit: 'pc', category: 'Office & Paper Supplies', reorderPoint: 6 },
  { docId: 'leyeco_inv_sticky_notes', description: 'Sticky Notes (3x3)', unit: 'pad', category: 'Office & Paper Supplies', reorderPoint: 10 },
  { docId: 'leyeco_inv_tape_clear', description: 'Transparent Tape (1 inch)', unit: 'roll', category: 'Office & Paper Supplies', reorderPoint: 6 },
  { docId: 'leyeco_inv_tape_masking', description: 'Masking Tape (1 inch)', unit: 'roll', category: 'Office & Paper Supplies', reorderPoint: 6 },
  { docId: 'leyeco_inv_tape_pack', description: 'Packaging Tape (2 inch)', unit: 'roll', category: 'Office & Paper Supplies', reorderPoint: 6 },
  { docId: 'leyeco_inv_logbook', description: 'Record Book / Logbook (300 Pages)', unit: 'pc', category: 'Office & Paper Supplies', reorderPoint: 5 },
  { docId: 'leyeco_inv_stamp_pad', description: 'Stamp Pad & Ink', unit: 'pc', category: 'Office & Paper Supplies', reorderPoint: 3 },

  // Printer, Billing & IT Consumables
  { docId: 'leyeco_inv_ink_black', description: 'Printer Ink Bottle (Black)', unit: 'bottle', category: 'Printer, Billing & IT Consumables', reorderPoint: 5 },
  { docId: 'leyeco_inv_ink_cyan', description: 'Printer Ink Bottle (Cyan)', unit: 'bottle', category: 'Printer, Billing & IT Consumables', reorderPoint: 3 },
  { docId: 'leyeco_inv_ink_magenta', description: 'Printer Ink Bottle (Magenta)', unit: 'bottle', category: 'Printer, Billing & IT Consumables', reorderPoint: 3 },
  { docId: 'leyeco_inv_ink_yellow', description: 'Printer Ink Bottle (Yellow)', unit: 'bottle', category: 'Printer, Billing & IT Consumables', reorderPoint: 3 },
  { docId: 'leyeco_inv_toner', description: 'Laser Toner Cartridge', unit: 'pc', category: 'Printer, Billing & IT Consumables', reorderPoint: 2 },
  { docId: 'leyeco_inv_thermal_roll', description: 'Thermal Receipt Paper Roll', unit: 'roll', category: 'Printer, Billing & IT Consumables', reorderPoint: 20 },
  { docId: 'leyeco_inv_billing_paper', description: 'Continuous Billing Paper', unit: 'box', category: 'Printer, Billing & IT Consumables', reorderPoint: 3 },
  { docId: 'leyeco_inv_ext_cord', description: 'Extension Cord / Surge Protector', unit: 'pc', category: 'Printer, Billing & IT Consumables', reorderPoint: 2 },
  { docId: 'leyeco_inv_usb_drive', description: 'USB Flash Drive (32GB)', unit: 'pc', category: 'Printer, Billing & IT Consumables', reorderPoint: 3 },
  { docId: 'leyeco_inv_mouse_kb', description: 'USB Mouse & Keyboard Set', unit: 'set', category: 'Printer, Billing & IT Consumables', reorderPoint: 2 },

  // Electrical, Metering & Line Hardware
  { docId: 'leyeco_inv_kwh_meter', description: 'Kilowatt-Hour (kWh) Meter', unit: 'pc', category: 'Electrical, Metering & Line Hardware', reorderPoint: 10 },
  { docId: 'leyeco_inv_meter_seal', description: 'Meter Seal', unit: 'pc', category: 'Electrical, Metering & Line Hardware', reorderPoint: 50 },
  { docId: 'leyeco_inv_duplex_wire', description: 'Service Drop Wire / Duplex Wire #6', unit: 'meter', category: 'Electrical, Metering & Line Hardware', reorderPoint: 100 },
  { docId: 'leyeco_inv_elec_tape', description: 'Electrical Tape', unit: 'roll', category: 'Electrical, Metering & Line Hardware', reorderPoint: 15 },
  { docId: 'leyeco_inv_breaker', description: 'Circuit Breaker', unit: 'pc', category: 'Electrical, Metering & Line Hardware', reorderPoint: 5 },
  { docId: 'leyeco_inv_fuse_link', description: 'Fuse Link', unit: 'pc', category: 'Electrical, Metering & Line Hardware', reorderPoint: 10 },
  { docId: 'leyeco_inv_led_bulb', description: 'LED Bulb / Floodlight', unit: 'pc', category: 'Electrical, Metering & Line Hardware', reorderPoint: 5 },

  // Safety Gear & PPE
  { docId: 'leyeco_inv_hard_hat', description: 'Safety Helmet (Hard Hat)', unit: 'pc', category: 'Safety Gear & PPE', reorderPoint: 3 },
  { docId: 'leyeco_inv_rubber_gloves', description: 'Insulated Rubber Gloves', unit: 'pair', category: 'Safety Gear & PPE', reorderPoint: 2 },
  { docId: 'leyeco_inv_safety_vest', description: 'Reflectorized Safety Vest', unit: 'pc', category: 'Safety Gear & PPE', reorderPoint: 5 },
  { docId: 'leyeco_inv_safety_harness', description: 'Safety Harness / Climbing Belt', unit: 'set', category: 'Safety Gear & PPE', reorderPoint: 2 },
  { docId: 'leyeco_inv_safety_boots', description: 'Safety Boots / Raincoat', unit: 'pair', category: 'Safety Gear & PPE', reorderPoint: 2 },

  // Janitorial & Building Supplies
  { docId: 'leyeco_inv_alcohol', description: '70% Ethyl Alcohol / Disinfectant', unit: 'bottle', category: 'Janitorial & Building Supplies', reorderPoint: 6 },
  { docId: 'leyeco_inv_hand_soap', description: 'Liquid Hand Soap', unit: 'bottle', category: 'Janitorial & Building Supplies', reorderPoint: 4 },
  { docId: 'leyeco_inv_tissue', description: 'Tissue Paper Roll', unit: 'pack', category: 'Janitorial & Building Supplies', reorderPoint: 5 },
  { docId: 'leyeco_inv_trash_bag', description: 'Trash Bag (Large / XL)', unit: 'roll', category: 'Janitorial & Building Supplies', reorderPoint: 5 },
  { docId: 'leyeco_inv_broom_mop', description: 'Broom / Mop Head', unit: 'pc', category: 'Janitorial & Building Supplies', reorderPoint: 2 },
  { docId: 'leyeco_inv_water_jug', description: 'Drinking Water Refill (5 Gal)', unit: 'gal', category: 'Janitorial & Building Supplies', reorderPoint: 5 },
];

const SEED_MARKER_KEY = 'inventory_catalog_seed_v1';

function normText(value: unknown): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function insertMissingDefaultInventoryItems(): Promise<{ addedCount: number }> {
  const existingRows = await db.select().from(inventoryItems);
  const existingDocIds = new Set(existingRows.map((r) => String(r.docId || '').trim()));
  const existingNames = new Set(
    existingRows.map((r) => normText((r.payload as Record<string, unknown>)?.description || ''))
  );

  const nowIso = new Date().toISOString();
  let addedCount = 0;

  for (const item of DEFAULT_LEYECO_INVENTORY_CATALOG) {
    const itemNorm = normText(item.description);
    if (existingDocIds.has(item.docId) || (itemNorm && existingNames.has(itemNorm))) {
      continue;
    }

    await db
      .insert(inventoryItems)
      .values({
        docId: item.docId,
        payload: {
          description: item.description,
          unit: item.unit,
          category: item.category,
          qtyOnHand: 0,
          reorderPoint: item.reorderPoint,
          isDefaultCatalog: true,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      })
      .onConflictDoNothing();

    addedCount += 1;
  }

  return { addedCount };
}

let bootSeedPromise: Promise<void> | null = null;

export async function ensureDefaultInventoryCatalogSeeded(): Promise<void> {
  if (bootSeedPromise) return bootSeedPromise;
  bootSeedPromise = (async () => {
    try {
      const markerRows = await db
        .select()
        .from(systemKv)
        .where(and(eq(systemKv.collectionName, 'system'), eq(systemKv.docId, SEED_MARKER_KEY)))
        .limit(1);

      if (markerRows.length > 0) {
        return;
      }

      const { addedCount } = await insertMissingDefaultInventoryItems();
      await db
        .insert(systemKv)
        .values({
          collectionName: 'system',
          docId: SEED_MARKER_KEY,
          data: {
            seededAt: new Date().toISOString(),
            catalogVersion: 1,
            addedCount,
          },
        })
        .onConflictDoNothing();
    } catch (err) {
      console.error('Default inventory catalog seed failed:', err);
      bootSeedPromise = null;
    }
  })();
  return bootSeedPromise;
}

export interface ArrivedPoItemInput {
  description: string;
  unit?: string;
  qty: number;
}

export interface ReceivePoInventoryResult {
  updatedCount: number;
  createdCount: number;
  totalUnitsAdded: number;
  details: Array<{ description: string; unit: string; addedQty: number; newQtyOnHand: number; created: boolean }>;
}

export async function receivePoItemsIntoInventory(params: {
  items: ArrivedPoItemInput[];
  poNo?: string;
  actorUid?: string;
}): Promise<ReceivePoInventoryResult> {
  const cleanItems = Array.isArray(params.items)
    ? params.items
        .map((it) => ({
          description: String(it?.description || '').trim(),
          unit: String(it?.unit || '').trim() || 'pc',
          qty: Math.max(0, Math.floor(Number(it?.qty || 0))),
        }))
        .filter((it) => it.description && it.qty > 0)
    : [];

  if (!cleanItems.length) {
    return { updatedCount: 0, createdCount: 0, totalUnitsAdded: 0, details: [] };
  }

  const existingRows = await db.select().from(inventoryItems);
  const nowIso = new Date().toISOString();
  const poNo = String(params.poNo || '').trim();
  const actorUid = String(params.actorUid || '').trim();

  let updatedCount = 0;
  let createdCount = 0;
  let totalUnitsAdded = 0;
  const details: ReceivePoInventoryResult['details'] = [];

  for (let idx = 0; idx < cleanItems.length; idx += 1) {
    const item = cleanItems[idx];
    const targetNorm = normText(item.description);
    if (!targetNorm) continue;

    let matchRow = existingRows.find(
      (r) => normText((r.payload as Record<string, unknown>)?.description || '') === targetNorm
    );
    if (!matchRow) {
      matchRow = existingRows.find((r) => {
        const n = normText((r.payload as Record<string, unknown>)?.description || '');
        return Boolean(n && (targetNorm.includes(n) || n.includes(targetNorm)));
      });
    }

    if (matchRow) {
      const prevPayload = (matchRow.payload as Record<string, unknown>) || {};
      const prevQty = Math.max(0, Number(prevPayload.qtyOnHand || 0));
      const newQtyOnHand = prevQty + item.qty;
      const nextPayload: Record<string, unknown> = {
        ...prevPayload,
        qtyOnHand: newQtyOnHand,
        unit: String(prevPayload.unit || '').trim() || item.unit,
        updatedAt: nowIso,
        ...(actorUid ? { updatedByUid: actorUid } : {}),
        ...(poNo ? { lastReceivedPoNo: poNo } : {}),
      };
      await db
        .update(inventoryItems)
        .set({ payload: nextPayload, updatedAt: new Date() })
        .where(eq(inventoryItems.docId, matchRow.docId));
      matchRow.payload = nextPayload;
      updatedCount += 1;
      totalUnitsAdded += item.qty;
      details.push({
        description: String(nextPayload.description || item.description),
        unit: String(nextPayload.unit || item.unit),
        addedQty: item.qty,
        newQtyOnHand,
        created: false,
      });
    } else {
      const slug = targetNorm.replace(/\s+/g, '_').slice(0, 28) || 'item';
      const newDocId = `po_inv_${Date.now()}_${idx}_${slug}`;
      const newPayload: Record<string, unknown> = {
        description: item.description,
        unit: item.unit,
        category: 'Custom / Other',
        qtyOnHand: item.qty,
        reorderPoint: 5,
        createdAt: nowIso,
        updatedAt: nowIso,
        ...(actorUid ? { createdByUid: actorUid, updatedByUid: actorUid } : {}),
        ...(poNo ? { lastReceivedPoNo: poNo } : {}),
      };
      await db.insert(inventoryItems).values({
        docId: newDocId,
        payload: newPayload,
      });
      existingRows.push({
        id: 0,
        docId: newDocId,
        payload: newPayload,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      createdCount += 1;
      totalUnitsAdded += item.qty;
      details.push({
        description: item.description,
        unit: item.unit,
        addedQty: item.qty,
        newQtyOnHand: item.qty,
        created: true,
      });
    }
  }

  return { updatedCount, createdCount, totalUnitsAdded, details };
}
