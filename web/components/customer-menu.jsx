"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowRight, ArrowUpRight, BookOpen, Check, ChevronLeft, ChevronRight, ClipboardList, Coffee, IceCreamBowl, LayoutGrid, MapPin, Menu as MenuIcon, Plus, QrCode, Search, ShoppingBag, Soup, Utensils, X } from "lucide-react";
import { Button } from "./ui/button";
import { ShopLogo } from "./shop-logo";
import { useCustomer } from "./customer-live";
import { CustomerDialog, ItemEditor, OrderHistory, ReviewCart } from "./customer-panels";
import { categories, money } from "./customer-model.mjs";

const icons = { savory: Soup, dessert: IceCreamBowl, drink: Coffee };
const features = [
  { category: "dessert", lead: "หวานเย็น", emphasis: "แบบจ้ำบ๊ะ", text: "ไอศกรีมกะทิ น้ำแข็งไส และท็อปปิ้งที่เลือกได้เอง", title: "ของหวานประจำร้าน" },
  { category: "savory", lead: "ของคาว", emphasis: "ร้อนจากครัว", text: "เลือกอาหารจานโปรดและปรับเครื่องตามเมนู", title: "อาหารคาวประจำร้าน" },
  { category: "drink", lead: "เติมความสดชื่น", emphasis: "ให้มื้อนี้", text: "เลือกเครื่องดื่มแก้วโปรดไว้คู่กับอาหารและของหวาน", title: "เครื่องดื่มประจำร้าน" },
];

function Brand() {
  return <a href="#jumba-top" className="jm-brand" aria-label="จ้ำบ๊ะ กลับด้านบน">
    <ShopLogo />
  </a>;
}

function Feature({ choose }) {
  const [index, setIndex] = useState(0);
  const current = features[index];
  const info = categories[current.category];
  return <section className={`jm-hero jm-hero-${current.category}`} aria-label="เมนูประจำร้าน">
    <div className="jm-hero-photo" key={info.image}>
      <img src={info.image} alt={current.title} fetchPriority="high" />
    </div>
    <div className="jm-hero-copy">
      <span className="jm-feature-label"><span/> {current.title}</span>
      <h1>{current.lead}<br/><em>{current.emphasis}</em></h1>
      <p>{current.text}</p>
      <button className="jm-feature-link" onClick={() => choose(current.category)}>ดูเมนู{info.name} <ArrowUpRight size={17}/></button>
    </div>
    <div className="jm-slides">
      <button aria-label="เมนูแนะนำก่อนหน้า" onClick={() => setIndex((index + 2) % 3)}><ChevronLeft size={20}/></button>
      <span aria-live="polite">{String(index + 1).padStart(2, "0")} <i>/</i> 03</span>
      <button aria-label="เมนูแนะนำถัดไป" onClick={() => setIndex((index + 1) % 3)}><ChevronRight size={20}/></button>
    </div>
  </section>;
}

export default function CustomerMenu({ table }) {
  const live = useCustomer(table);
  const { menu, draft, tableState, orders } = live;
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [panel, setPanel] = useState(null);
  const [editor, setEditor] = useState(null);
  const [added, setAdded] = useState("");
  const list = useRef(null);
  const lastBill = useRef(undefined);
  const items = menu?.items ?? [];
  const byItem = useMemo(() => new Map(menu?.items.map((i) => [i.id, i])), [menu]);
  const byOption = useMemo(() => new Map(menu?.options.map((o) => [o.id, o])), [menu]);
  const count = draft.lines.reduce((sum, line) => sum + line.quantity, 0);
  const billId = tableState?.billId;
  const searchable = query.trim().toLocaleLowerCase("th-TH");
  const visible = items.filter((i) => (category === "all" || i.category === category) && i.name.toLocaleLowerCase("th-TH").includes(searchable));

  useEffect(() => {
    if (!tableState) return;
    if (lastBill.current !== undefined && lastBill.current !== billId) {
      setPanel(null); setEditor(null); setAdded("");
    }
    lastBill.current = billId;
  }, [billId, tableState]);
  useEffect(() => {
    if (!added) return;
    const timer = setTimeout(() => setAdded(""), 2600);
    return () => clearTimeout(timer);
  }, [added]);

  function choose(value) {
    setCategory(value); setQuery("");
    list.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function showEditor(item, line = null) {
    setEditor({ itemId: item.id, line, billId });
    setPanel("item");
  }
  function applyLine(line) {
    if (!billId || editor.billId !== billId) return;
    const lines = editor.line ? draft.lines.map((l) => l.key === editor.line.key ? line : l) : [...draft.lines, line];
    const courses = new Set(lines.map((entry) => byItem.get(entry.itemId)?.category));
    const coursePreference = courses.has("savory") && courses.has("dessert") ? (draft.coursePreference || "savory_first") : "";
    if (live.update({ lines, coursePreference })) {
      setPanel(editor.line ? "cart" : null);
      setAdded(editor.line ? "แก้ไขตะกร้าแล้ว" : "เพิ่มลงตะกร้าแล้ว");
    }
  }
  const activeItem = byItem.get(editor?.itemId);
  const cartAction = () => { setPanel(table ? "cart" : "scan"); };
  let infoText = "สแกน QR ที่โต๊ะเพื่อสั่งอาหาร";
  if (table) {
    infoText = live.tableError || "กำลังตรวจสอบโต๊ะ";
    if (tableState) infoText = billId ? "พร้อมรับออเดอร์" : "กำลังตรวจสอบรอบบิล";
    if (billId && orders.length) {
      const latest = orders.reduce((last, order) => order.createdAt > last.createdAt ? order : last);
      infoText = latest.status === "cancelled" ? "ออเดอร์ล่าสุดถูกยกเลิก" : "สั่งอาหารแล้ว";
    }
    if (tableState?.ended) infoText = "ปิดบิลแล้ว · สแกน QR อีกครั้งสำหรับมื้อใหม่";
  }
  function openHistory() {
    live.refresh();
    setPanel("orders");
  }
  const headerActions = <><button className="jm-nav-link" onClick={() => choose("all")}><BookOpen size={17}/> เมนูอาหาร</button>
    {table && <button className="jm-nav-link" onClick={openHistory}><ClipboardList size={17}/> ออเดอร์ของฉัน</button>}</>;

  return <div className="jm" id="jumba-top">
    <header className="jm-header"><div className="jm-header-inner">
      <Brand/><nav aria-label="เมนูหลัก" className="jm-desktop-nav">{headerActions}</nav>
      <div className="jm-header-actions">
        {table ? <><span className="jm-table"><MapPin size={16}/> โต๊ะ {table}</span><button className="jm-cart-button" onClick={cartAction} aria-label={`ตะกร้า ${count} รายการ`}><ShoppingBag size={17}/><span>ตะกร้า</span><b>{count}</b></button></> :
          <button className="jm-scan-button" onClick={cartAction}><QrCode size={17}/><span>สแกนเพื่อสั่งอาหาร</span></button>}
        <button className="jm-mobile-nav" aria-label="เปิดเมนูหลัก" onClick={() => setPanel("nav")}><MenuIcon size={22}/></button>
      </div>
    </div></header>
    <main className="jm-main">
      <Feature choose={choose} />
      {table && <div className="jm-table-info"><MapPin size={16}/><strong>โต๊ะ {table}</strong><span role="status">{infoText}</span>{!billId && !tableState?.ended && <button onClick={live.refresh}>ตรวจสอบโต๊ะ</button>}{billId && <button onClick={openHistory}>ออเดอร์ของฉัน <ChevronRight size={15}/></button>}</div>}
      <section className="jm-cat-section" aria-labelledby="jm-cat-title">
        <div className="jm-section-heading"><h2 id="jm-cat-title">เลือกตามหมวด</h2><button className="jm-text-button" onClick={() => choose("all")}>ดูเมนูทั้งหมด <ArrowRight size={16}/></button></div>
        <div className="jm-categories">
          {Object.entries(categories).map(([id, cat]) => {
            const Icon = icons[id];
            return <button key={id} className={`jm-category jm-cat-${id}`} onClick={() => choose(id)}>
              <div className="jm-category-picture"><img alt="" src={cat.image} loading="lazy"/></div>
              <div className="jm-category-copy"><span className="jm-category-en">{cat.english}</span><strong>{cat.name}</strong></div>
              <span className="jm-category-arrow"><ArrowUpRight size={18}/></span><Icon className="jm-category-icon" size={22}/>
            </button>;
          })}
        </div>
      </section>
      <section className="jm-list-section" ref={list} aria-labelledby="jm-menu-title">
        <div className="jm-section-heading jm-list-heading"><div><span className="jm-overline">MENU</span><h2 id="jm-menu-title">รายการอาหาร</h2></div>
          <label className="jm-search"><Search size={18}/><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="ค้นหาเมนู" placeholder="ค้นหาเมนู"/></label>
        </div>
        <div className="jm-tabs" aria-label="กรองรายการอาหาร">
          {[["all", { name: "ทั้งหมด" }], ...Object.entries(categories)].map(([id, cat]) => {
            const Icon = icons[id] || LayoutGrid;
            return <button key={id} aria-pressed={id === category} onClick={() => setCategory(id)}><Icon size={15}/>{cat.name}</button>;
          })}
        </div>
        {live.menuError && <div className="jm-alert" role="status">ยังอัปเดตเมนูไม่ได้ <button onClick={live.refresh}>ลองอีกครั้ง</button></div>}
        {!menu && !live.menuError && <p className="jm-muted" role="status">กำลังโหลดเมนู…</p>}
        {menu && !visible.length && <p className="jm-empty">ไม่พบรายการอาหารที่ตรงกับตัวเลือกนี้</p>}
        {Object.entries(categories).map(([id, cat]) => {
          const matches = visible.filter((m) => m.category === id);
          if (!matches.length) return null;
          const Icon = icons[id];
          return <section key={id} className="jm-menu-group"><div className="jm-menu-group-title"><Icon size={20}/><h3>{cat.name}</h3><span>{matches.length} รายการ</span>{menu?.hours?.[id] === false && <small>ปิดรับออเดอร์</small>}</div>
            <div className="jm-menu-grid">{matches.map((m) => <button key={m.id} className="jm-menu-row" onClick={() => showEditor(m)}>
              <div><strong>{m.name}</strong><small>{!m.available ? (!m.inStock ? "สินค้าหมด" : "ยังไม่พร้อมสั่ง") : (m.groups.length ? "เลือกตัวเลือกได้" : cat.name)}</small></div>
              <span className="jm-price">฿{money(m.price)}</span><span className="jm-add-icon">{m.available ? <Plus size={17}/> : <ChevronRight size={17}/>}</span>
            </button>)}</div></section>;
        })}
      </section>
    </main>
    <footer className="jm-footer"><Brand/><a href="https://www.facebook.com/profile.php?id=100094531193887" target="_blank" rel="noreferrer">Facebook ของร้าน ↗</a></footer>
    {table && billId && count > 0 && !panel && <button className="jm-floating" onClick={cartAction}><ShoppingBag size={19}/> ดูตะกร้า <b>{count}</b><ChevronRight size={18}/></button>}
    {!panel && live.notice && <div className="jm-toast jm-notice" role="status">{live.notice}<button aria-label="ปิดข้อความ" onClick={() => live.setNotice("")}><X size={16}/></button></div>}
    {added && !panel && !live.notice && <div className="jm-toast" role="status"><Check size={16}/>{added}</div>}
    {panel && <CustomerDialog close={() => { if (!live.sending) setPanel(null); }} title={panel === "cart" ? "ตะกร้าของฉัน" : panel === "orders" ? "ออเดอร์ของฉัน" : panel === "item" ? (activeItem?.name || "รายละเอียดเมนู") : panel === "nav" ? "เมนูหลัก" : "สั่งอาหารที่โต๊ะ"}>
      {panel === "scan" && <div className="jm-welcome"><QrCode size={44}/><h3>สแกน QR ที่โต๊ะ</h3><p>เปิดกล้องโทรศัพท์แล้วสแกน QR Code ประจำโต๊ะ เพื่อเพิ่มอาหารลงตะกร้าและส่งออเดอร์ให้ร้าน</p><Button className="jm-primary" onClick={() => setPanel(null)}>กลับไปดูเมนู</Button></div>}
      {panel === "nav" && <div className="jm-dialog-nav"><button onClick={() => { setPanel(null); choose("all"); }}><Utensils size={18}/> เมนูอาหาร <ArrowDown size={16}/></button>{table && <button onClick={openHistory}><ClipboardList size={18}/> ออเดอร์ของฉัน <ChevronRight size={16}/></button>}<button onClick={cartAction}>{table ? <ShoppingBag size={18}/> : <QrCode size={18}/>} {table ? "ตะกร้าของฉัน" : "สแกนเพื่อสั่งอาหาร"} <ChevronRight size={16}/></button></div>}
      {panel === "item" && activeItem && <ItemEditor key={editor.line?.key || editor.itemId} item={activeItem} line={editor.line} byOption={byOption} add={applyLine} canOrder={Boolean(billId && !draft.pending)} blocked={draft.pending ? "มีออเดอร์รอยืนยันในตะกร้า" : infoText}/>}
      {panel === "cart" && <ReviewCart live={live} table={table} byItem={byItem} byOption={byOption} edit={showEditor} done={() => setPanel("orders")} close={() => setPanel(null)}/>}
      {panel === "orders" && <OrderHistory orders={orders} table={table} billId={billId} error={live.tableError} refresh={live.refresh} close={() => setPanel(null)}/>}
    </CustomerDialog>}
  </div>;
}
