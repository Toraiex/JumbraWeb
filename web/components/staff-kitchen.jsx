"use client";

import { useState } from "react";
import { CookingPot, Check, Pencil, Ban, Clock3, UserRound } from "lucide-react";
import { Action, Alert, Dialog, Empty, money, timeOf, categories, courseNames, request } from "./staff-common";
import { unitPrice, selectionError } from "./customer-model.mjs";

export function LineDetails({ line }) {
  return <div className="st-line-description"><strong>{line.name}</strong>
    {line.optionNames?.length > 0 && <small>{line.optionNames.join(" · ")}</small>}
    {line.note && <span className="st-note">หมายเหตุ · {line.note}</span>}
    {line.status === "cancelled" && <small className="st-danger-text">ยกเลิก · {line.reason}</small>}
  </div>;
}

function LineEdit({ target, menu, close, refresh }) {
  const { order, line, mode } = target;
  const [itemId, setItem] = useState(line.itemId);
  const [optionIds, setOptions] = useState(line.optionIds || []);
  const [quantity, setQuantity] = useState(line.quantity);
  const [note, setNote] = useState(line.note || "");
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const item = menu.items.find(item => item.id === itemId);
  const options = new Map(menu.options.map(option => [option.id, option]));
  function changeOption(group, id, checked) {
    setOptions(current => checked
      ? [...current.filter(value => group.max !== 1 || !group.options.includes(value)), id]
      : current.filter(value => value !== id));
  }
  async function save(event) {
    event.preventDefault();
    if (!reason.trim()) return setError("กรุณาระบุเหตุผล");
    const sameRecipe = itemId === line.itemId && optionIds.length === line.optionIds.length && optionIds.every(id => line.optionIds.includes(id));
    if (mode === "edit" && !sameRecipe) {
      const issue = selectionError(item, optionIds, options);
      if (issue) return setError(issue);
    }
    setBusy(true); setError("");
    try {
      await request(`staff/orders/${encodeURIComponent(order.id)}/lines/${encodeURIComponent(line.id)}`, "PATCH",
        mode === "cancel" ? { status: "cancelled", reason: reason.trim() }
          : { itemId, optionIds, quantity: Number(quantity), note: note.trim(), reason: reason.trim() });
      await refresh();
      close();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  return <Dialog title={mode === "cancel" ? "ยกเลิกรายการ" : "แก้ไขรายการ"} close={() => { if (!busy) close(); }}>
    <form onSubmit={save} className="st-form">
      <div className="st-context"><b>โต๊ะ {order.table}</b><span>{line.name} × {line.quantity}</span></div>
      {mode === "edit" && <>
        <label>เมนู<select value={itemId} onChange={e => { setItem(e.target.value); setOptions([]); }}>
          {menu.items.map(item => <option key={item.id} value={item.id} disabled={!item.available}>{item.name}{!item.available && " · ปิดขาย"}</option>)}</select></label>
        {item?.groups?.map(group => <fieldset key={group.name}><legend>{group.name} <small>เลือก {group.min}–{group.max}</small></legend>
          <div className="st-options">{group.options.map(id => {
            const option = menu.options.find(option => option.id === id);
            const checked = optionIds.includes(id);
            const atMax = group.max !== 1 && group.options.filter(id => optionIds.includes(id)).length >= group.max;
            return <label className="st-check" key={id}><input type="checkbox" checked={checked}
              disabled={!checked && (atMax || !option?.available)} onChange={e => changeOption(group, id, e.target.checked)} />{option?.name || id}{option?.price > 0 && ` +${money(option.price)}`}</label>;
          })}</div></fieldset>)}
        <label>จำนวน<input type="number" required min="1" max="99" step="1" value={quantity} onChange={e => setQuantity(e.target.value)} /></label>
        <label>หมายเหตุจากลูกค้า<textarea maxLength="240" value={note} onChange={e => setNote(e.target.value)} rows="2" /></label>
        {item && <div className="st-between"><span>ยอดรายการใหม่</span><b>{money(unitPrice(item, optionIds, options) * Number(quantity))}</b></div>}
      </>}
      <label>เหตุผลที่{mode === "cancel" ? "ยกเลิก" : "แก้ไข"}<textarea required value={reason} onChange={e => setReason(e.target.value)} rows="2" /></label>
      <Alert message={error} />
      <Action type="submit" tone={mode === "cancel" ? "danger" : "primary"} disabled={busy}>{busy ? "กำลังบันทึก…" : mode === "cancel" ? "ยืนยันยกเลิกรายการ" : "บันทึกการแก้ไข"}</Action>
    </form>
  </Dialog>;
}

export function Kitchen({ data, menu, refresh }) {
  const [filter, setFilter] = useState("queue");
  const [target, setTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const liveBills = new Set(data.tables.map(table => table.billId).filter(Boolean));
  const orders = data.orders.filter(order => liveBills.has(order.billId)).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const pending = order => order.status !== "cancelled" && order.lines.some(line => line.status === "pending");
  const queue = orders.filter(pending);
  const visible = filter === "queue" ? queue : orders;
  async function change(path, status) {
    setBusy(true); setError("");
    try { await request(path, "PATCH", { status }); await refresh(); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  return <>
    <div className="st-section-head"><div><h1>คิวครัว</h1><p>เรียงตามเวลาที่ลูกค้าสั่ง</p></div><div className="st-segment">
      <button aria-pressed={filter === "queue"} onClick={() => setFilter("queue")}>รอเสิร์ฟ <b>{queue.length}</b></button>
      <button aria-pressed={filter === "all"} onClick={() => setFilter("all")}>ทั้งหมด</button>
    </div></div>
    <Alert message={error} />
    {!visible.length && <Empty icon={CookingPot} title={filter === "queue" ? "ไม่มีออเดอร์รอเสิร์ฟ" : "ยังไม่มีออเดอร์"} detail="ออเดอร์จากลูกค้าจะแสดงที่นี่โดยอัตโนมัติ" />}
    <div className="st-orders">{visible.map(order => {
      const path = `staff/orders/${encodeURIComponent(order.id)}`;
      const categoryOrder = order.coursePreference === "dessert_first" ? ["dessert","savory","drink"] : ["savory","dessert","drink"];
      return <article key={order.id} className="st-card st-ticket">
        <header><div><div className="st-title-line"><h2>โต๊ะ {order.table}</h2><span className={`st-tag ${pending(order) ? "warm" : ""}`}>{order.status === "cancelled" ? "ยกเลิก" : !pending(order) ? "เสิร์ฟครบแล้ว" : order.status === "accepted" ? "กำลังทำ" : "รอรับออเดอร์"}</span></div>
          <p className="st-meta"><span><Clock3 />{timeOf(order.createdAt)} น.</span><span><UserRound />{order.nickname || "ลูกค้า"}</span></p></div>
          {order.status === "active" && pending(order) && <Action tone="primary" disabled={busy} onClick={() => change(path, "accepted")}><Check />รับออเดอร์</Action>}
        </header>
        {courseNames[order.coursePreference] && <div className="st-course">{courseNames[order.coursePreference]}</div>}
        {categoryOrder.map(category => {
          const lines = order.lines.filter(line => (line.category || menu.items.find(item => item.id === line.itemId)?.category) === category);
          if (!lines.length) return null;
          return <section key={category} className="st-course-group"><h3>{categories[category]}</h3>{lines.map(line => <div key={line.id} className="st-ticket-line">
          <b className="st-qty">{line.quantity}×</b><LineDetails line={line} />
          <div className="st-line-actions">{line.status === "pending" && order.status === "accepted" && <Action tone="soft" disabled={busy} onClick={() => change(`${path}/lines/${encodeURIComponent(line.id)}`, "served")}><Check />เสิร์ฟแล้ว</Action>}
          {line.status === "served" && <span className="st-tag green">เสิร์ฟแล้ว</span>}
          {line.status !== "cancelled" && order.status !== "cancelled" && <>
            <Action className="st-square" disabled={busy} aria-label={`แก้ไข ${line.name}`} title="แก้ไขรายการ" onClick={() => setTarget({ order, line, mode: "edit" })}><Pencil /></Action>
            <Action className="st-square" disabled={busy} aria-label={`ยกเลิก ${line.name}`} title="ยกเลิกรายการ" onClick={() => setTarget({ order, line, mode: "cancel" })}><Ban /></Action></>}
          </div>
        </div>)}</section>;})}
      </article>;
    })}</div>
    {target && <LineEdit target={target} menu={menu} close={() => setTarget(null)} refresh={refresh} />}
  </>;
}
