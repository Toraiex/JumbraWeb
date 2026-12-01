"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronRight, ClipboardList, Minus, Pencil, Plus, RefreshCw, ShoppingBag, Trash2, X } from "lucide-react";
import { Button } from "./ui/button";
import { categories, makeId, money, selectionError, unitPrice } from "./customer-model.mjs";

export function CustomerDialog({ title, close, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    const original = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { dialog.close(); document.body.style.overflow = original; };
  }, []);
  return <dialog className="jm-dialog" ref={ref} aria-labelledby="jm-dialog-title" onCancel={(event) => { event.preventDefault(); close(); }} onClick={(event) => { if (event.target === ref.current) close(); }}>
    <div className="jm-dialog-inner">
      <div className="jm-dialog-header"><h2 id="jm-dialog-title">{title}</h2><button aria-label="ปิดหน้าต่าง" onClick={close}><X size={22}/></button></div>
      {children}
    </div>
  </dialog>;
}

function Stepper({ quantity, setQuantity, disabled = false }) {
  return <div className="jm-stepper" aria-label="จำนวน">
    <button type="button" aria-label="ลดจำนวน" disabled={disabled || quantity <= 1} onClick={() => setQuantity(quantity - 1)}><Minus size={16}/></button>
    <strong aria-live="polite">{quantity}</strong>
    <button type="button" aria-label="เพิ่มจำนวน" disabled={disabled || quantity >= 99} onClick={() => setQuantity(quantity + 1)}><Plus size={16}/></button>
  </div>;
}

export function ItemEditor({ item, line, byOption, canOrder, blocked, add }) {
  const [ids, setIds] = useState(line?.optionIds || []);
  const [quantity, setQuantity] = useState(line?.quantity || 1);
  const [note, setNote] = useState(line?.note || "");
  const error = selectionError(item, ids, byOption);
  const price = unitPrice(item, ids, byOption);
  function toggle(group, id) {
    if (ids.includes(id)) setIds(ids.filter((selected) => selected !== id));
    else if (group.max === 1) setIds([...ids.filter((selected) => !group.options.includes(selected)), id]);
    else setIds([...ids, id]);
  }
  return <>
    <div className="jm-panel-body">
      <div className="jm-item-meta"><span>{categories[item.category]?.name}</span><strong>เริ่มต้น ฿{money(item.price)}</strong></div>
      {item.groups.map((g) => {
        const selected = ids.filter((id) => g.options.includes(id)).length;
        return <fieldset className="jm-group-options" key={g.name}><legend>{g.name}</legend>
          <p>{g.extra > 0 ? `รวม ${g.included} อย่างแรก · เพิ่มอย่างละ ฿${money(g.extra)}` : g.min > 0 ? `กรุณาเลือก ${g.min} อย่าง` : `เลือกได้สูงสุด ${g.max} อย่าง`}</p>
          <div className="jm-chips">{g.options.map((id) => {
            const option = byOption.get(id);
            if (!option) return null;
            const checked = ids.includes(id);
            const unavailable = !option.available;
            const disabled = !checked && (unavailable || (g.max !== 1 && selected >= g.max));
            return <button key={id} type="button" aria-pressed={checked} disabled={disabled} onClick={() => toggle(g, id)}>
              {checked && <Check size={14}/>} {option.name}
              {unavailable ? <small>{option.price == null ? "ยังไม่เปิดขาย" : "หมด"}</small> : option.price > 0 && <small>+฿{money(option.price)}</small>}
            </button>;
          })}</div>
        </fieldset>;
      })}
      <label className="jm-field"><strong>หมายเหตุถึงร้าน <small>(ถ้ามี)</small></strong><textarea maxLength={240} rows={2} placeholder="เช่น หวานน้อย" value={note} onChange={(e) => setNote(e.target.value)}/></label>
      <div className="jm-item-quantity"><strong>จำนวน</strong><Stepper quantity={quantity} setQuantity={setQuantity}/></div>
    </div>
    <div className="jm-panel-footer">{(!canOrder || error) && <p role="status">{canOrder ? error : blocked}</p>}<Button className="jm-primary" disabled={!canOrder || !!error} onClick={() => add({ key: line?.key || makeId(), itemId: item.id, name: item.name, optionIds: ids, quantity, note: note.trim() })}><ShoppingBag size={18}/>{line ? "บันทึกการแก้ไข" : "เพิ่มลงตะกร้า"}<strong>฿{money(price * quantity)}</strong></Button></div>
  </>;
}

export function ReviewCart({ table, live, byItem, byOption, edit, done, close }) {
  const { draft, tableState, sending, update } = live;
  const { lines, nickname, pending, coursePreference } = draft;
  const locked = sending || !!pending;
  if (!tableState?.billId || !lines.length) return <div className="jm-welcome"><ShoppingBag size={42}/><h3>{tableState?.billId ? "ตะกร้ายังว่างอยู่" : "ยังสั่งอาหารไม่ได้"}</h3><p>{tableState?.billId ? "เลือกเมนูแล้วเพิ่มรายการที่ต้องการลงตะกร้า" : live.tableError || (tableState?.ended ? "ปิดบิลแล้ว · สแกน QR อีกครั้งสำหรับมื้อใหม่" : "กำลังตรวจสอบโต๊ะ")}</p><Button className="jm-primary" onClick={close}>เลือกดูเมนู</Button></div>;
  let total = 0;
  const items = lines.map((line) => {
    const item = byItem.get(line.itemId);
    const amount = item ? unitPrice(item, line.optionIds, byOption) * line.quantity : 0;
    total += amount;
    return { line, item, amount, error: selectionError(item, line.optionIds, byOption) };
  });
  const cats = new Set(items.map(({ item }) => item?.category));
  const mixed = cats.has("savory") && cats.has("dessert");
  const canSubmit = !!nickname.trim() && (!mixed || !!coursePreference) && !items.some(({ error }) => !!error) && !live.menuError && !live.tableError;
  function changeLines(next) {
    const nextCats = new Set(next.map((l) => byItem.get(l.itemId)?.category));
    update({ lines: next, coursePreference: nextCats.has("savory") && nextCats.has("dessert") ? coursePreference : "" });
  }
  return <>
    <div className="jm-panel-body">
      <div className="jm-item-meta"><span>โต๊ะ {table}</span><strong>{lines.reduce((sum, l) => sum + l.quantity, 0)} ชิ้น</strong></div>
      {items.map(({ line, item, amount, error }) => <article className="jm-cart-line" key={line.key}>
        <div className="jm-cart-title"><strong>{item?.name || line.name}</strong><strong>฿{money(amount)}</strong></div>
        {line.optionIds.length > 0 && <p>{line.optionIds.map((id) => byOption.get(id)?.name || id).join(" · ")}</p>}
        {line.note && <p>หมายเหตุ · {line.note}</p>}{error && <p className="jm-error">{error}</p>}
        <div className="jm-cart-tools"><Stepper quantity={line.quantity} disabled={locked} setQuantity={(q) => changeLines(lines.map((l) => l.key === line.key ? { ...l, quantity: q } : l))}/>
          <button disabled={locked || !item} onClick={() => edit(item, line)} aria-label={"แก้ไข " + line.name}><Pencil size={16}/></button>
          <button disabled={locked} onClick={() => changeLines(lines.filter((l) => l.key !== line.key))} aria-label={"ลบ " + line.name}><Trash2 size={16}/></button>
        </div>
      </article>)}
      <label className="jm-field"><strong>ชื่อเรียกสำหรับเสิร์ฟ</strong><input maxLength={40} value={nickname} disabled={locked} onChange={(e) => update({ nickname: e.target.value })} placeholder="ชื่อเล่นของคุณ" autoComplete="nickname" required/></label>
      {mixed && <fieldset className="jm-group-options"><legend>ต้องการรับอะไรก่อน?</legend><div className="jm-chips">{[["savory_first","อาหารคาวก่อน"],["dessert_first","ของหวานก่อน"]].map(([id,name]) => <button key={id} disabled={locked} aria-pressed={coursePreference === id} onClick={() => update({ coursePreference: id })}>{coursePreference === id && <Check size={14}/>} {name}</button>)}</div></fieldset>}
      {(live.menuError || live.tableError) && <div className="jm-alert">การเชื่อมต่อขัดข้อง <button onClick={live.refresh}>เชื่อมต่ออีกครั้ง</button></div>}
      {pending && !sending && <p className="jm-alert">มีออเดอร์รอยืนยัน กดส่งอีกครั้งเพื่อตรวจสอบกับร้าน</p>}
    </div>
    <div className="jm-panel-footer">{live.notice && <p className="jm-error" role="status">{live.notice}</p>}<div className="jm-total"><span>ยอดรวม</span><strong>฿{money(total)}</strong></div>
      <Button className="jm-primary" disabled={sending || (!pending && !canSubmit)} onClick={async () => { if (await live.submit()) done(); }}>{sending ? "กำลังส่งออเดอร์…" : pending ? "ตรวจสอบและส่งอีกครั้ง" : "ยืนยันส่งออเดอร์"}<ChevronRight size={18}/></Button>
    </div>
  </>;
}

export function OrderHistory({ orders, table, billId, error, refresh, close }) {
  const sorted = [...orders].sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt));
  return <div className="jm-panel-body">
    <div className="jm-item-meta"><span>โต๊ะ {table}</span><button className="jm-text-button" onClick={refresh}><RefreshCw size={15}/> อัปเดต</button></div>
    {error && <div className="jm-alert" role="status">{error}</div>}
    {sorted.length === 0 && <div className="jm-welcome"><ClipboardList size={40}/><h3>ยังไม่มีออเดอร์ในรอบนี้</h3><p>{billId ? "รายการที่สั่งสำเร็จจะแสดงที่นี่" : "สแกน QR ประจำโต๊ะเพื่อเริ่มสั่งอาหาร"}</p><Button className="jm-primary" onClick={close}>กลับไปดูเมนู</Button></div>}
    {sorted.map((order) => {
      const status = order.status === "cancelled" ? "ยกเลิกออเดอร์" : "สั่งอาหารแล้ว";
      return <article className="jm-order" key={order.id}><div className="jm-cart-title"><strong>{order.nickname}</strong><span className={order.status === "cancelled" ? "jm-error" : "jm-status"}>{status}</span></div>
        <p className="jm-muted">{new Date(order.createdAt).toLocaleString("th-TH",{timeZone:"Asia/Bangkok",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"})} น.</p>
        {order.coursePreference && <p>{order.coursePreference === "savory_first" ? "เสิร์ฟอาหารคาวก่อน" : "เสิร์ฟของหวานก่อน"}</p>}
        {order.reason && <p className="jm-error">เหตุผล · {order.reason}</p>}
        {order.lines.map((line, i) => <div key={line.id || i} className="jm-history-line">
          <p><b>{line.quantity} × {line.name}</b><span>฿{money(line.status === "cancelled" ? 0 : line.quantity * line.unitPrice)}</span></p>
          {line.optionNames?.length > 0 && <small>{line.optionNames.join(" · ")}</small>}{line.note && <small>หมายเหตุ · {line.note}</small>}
          {line.status === "cancelled" && <small>ยกเลิก{line.reason ? " · " + line.reason : ""}</small>}
        </div>)}
        <div className="jm-total"><span>ยอดออเดอร์</span><strong>฿{money(order.total)}</strong></div>
      </article>;
    })}
  </div>;
}
