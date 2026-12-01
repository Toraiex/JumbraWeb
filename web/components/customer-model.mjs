export const categories = {
  savory: { name: "อาหารคาว", english: "SAVORY", image: "/images/savory.jpg" },
  dessert: { name: "ของหวาน", english: "DESSERT", image: "/images/dessert.jpg" },
  drink: { name: "เครื่องดื่ม", english: "DRINKS", image: "/images/drink.jpg" },
};

export function unitPrice(item, optionIds, byOption) {
  const optionCost = optionIds.reduce((sum, id) => sum + (byOption.get(id)?.price ?? 0), 0);
  const extraCost = (item.groups ?? []).reduce((sum, group) => {
    const selected = group.options.filter((id) => optionIds.includes(id)).length;
    return sum + Math.max(0, selected - (group.included ?? selected)) * (group.extra ?? 0);
  }, 0);
  return item.price + optionCost + extraCost;
}

export function selectionError(item, ids, byOption) {
  if (!item?.available) return "เมนูนี้ยังไม่พร้อมสั่ง";
  if (ids.some((id) => !byOption.get(id)?.available)) return "ตัวเลือกที่เลือกไว้ไม่พร้อมสั่ง กรุณาเลือกใหม่";
  const groups = item.groups ?? [];
  if (ids.some((id) => !groups.some((group) => group.options.includes(id)))) return "ตัวเลือกของเมนูนี้เปลี่ยนแล้ว กรุณาเลือกใหม่";
  for (const group of groups) {
    const count = group.options.filter((id) => ids.includes(id)).length;
    if (count < group.min) return `กรุณาเลือก${group.name}อย่างน้อย ${group.min} อย่าง`;
    if (group.max != null && count > group.max) return `เลือก${group.name}ได้ไม่เกิน ${group.max} อย่าง`;
  }
  return "";
}

export function emptyDraft() {
  return { nickname: "", lines: [], coursePreference: "", pending: null };
}

export function draftKey(table, billId) {
  return "jumba:cart:" + encodeURIComponent(table) + ":" + encodeURIComponent(billId);
}

export function loadDraft(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (!saved || !Array.isArray(saved.lines)) return emptyDraft();
    return { ...emptyDraft(), ...saved };
  } catch {
    return emptyDraft();
  }
}

export function makeId() {
  return globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + "-" + Math.random().toString(36).slice(2) + "-" + Math.random().toString(36).slice(2);
}

export function money(amount) {
  return new Intl.NumberFormat("th-TH", { maximumFractionDigits: 2 }).format(amount);
}
