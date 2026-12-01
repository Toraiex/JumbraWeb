"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, BookOpen, ChartNoAxesColumn, ChefHat, Ellipsis, KeyRound, LogOut, RefreshCw, Store, UsersRound } from "lucide-react";
import { Action, Alert, Brand, request, timeOf } from "../../components/staff-common";
import { Kitchen } from "../../components/staff-kitchen";
import { Tables } from "../../components/staff-tables";
import { Dashboard, Inventory } from "../../components/staff-management";
import "../staff.css";

const sections = [
  ["kitchen", "คิวครัว", ChefHat], ["tables", "โต๊ะและบิล", UsersRound],
  ["inventory", "เมนูและสต็อก", BookOpen], ["report", "สรุปยอด", ChartNoAxesColumn],
];

function Login({ enter }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault(); setError(""); setBusy(true);
    try {
      await request("staff/login", "POST", { password });
      setPassword(""); await enter();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  return <div className="st-login-shell"><article className="st-login-card">
    <div className="st-login-brand"><Brand /><Store className="st-store-mark" strokeWidth={1.2} /></div>
    <form onSubmit={submit} className="st-form"><div><h1>เข้าสู่ระบบพนักงาน</h1><p className="st-muted">ใช้รหัสผ่านร้านเพื่อจัดการออเดอร์และบิล</p></div>
      <label>รหัสผ่านพนักงาน<span className="st-password"><KeyRound /><input autoComplete="current-password" name="password" type="password" required value={password} onChange={e => setPassword(e.target.value)} /></span></label>
      <Alert message={error} /><Action type="submit" tone="primary" disabled={busy}>{busy ? "กำลังเข้าสู่ระบบ…" : "เข้าสู่ระบบ"}<ArrowRight /></Action>
    </form></article></div>;
}

export default function StaffPage() {
  const [auth, setAuth] = useState("loading");
  const [tab, setTab] = useState("kitchen");
  const [dashboard, setDashboard] = useState(null);
  const [menu, setMenu] = useState(null);
  const [error, setError] = useState("");
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [updated, setUpdated] = useState("");
  const [connected, setConnected] = useState(false);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const call = ++sequence.current;
    try {
      const [nextDashboard, nextMenu] = await Promise.all([request("staff/dashboard"), request("menu")]);
      if (call !== sequence.current) return;
      setDashboard(nextDashboard); setMenu(nextMenu); setAuth("in"); setError(""); setUpdated(new Date().toISOString());
    } catch (err) {
      if (call !== sequence.current) return;
      if (err.status === 401 || err.status === 403) { setAuth("out"); setMenu(null); setDashboard(null); setError(""); }
      else { setError(err.message); }
    }
  }, []);
  useEffect(() => { refresh(); return () => { sequence.current++; }; }, [refresh]);
  useEffect(() => {
    if (auth !== "in") return;
    let stopped = false;
    let socket;
    let timer;
    let retryDelay = 1000;
    function connect() {
      if (stopped) return;
      const url = new URL("/api/staff/live", window.location.href);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(url);
      let received = false;
      socket.onmessage = event => {
        if (stopped) return;
        const state = JSON.parse(event.data);
        sequence.current++;
        received = true;
        retryDelay = 1000;
        setDashboard(state.dashboard);
        if (state.menu) setMenu(state.menu);
        setUpdated(new Date().toISOString());
        setConnected(true);
        setError("");
      };
      socket.onclose = event => {
        if (stopped) return;
        setConnected(false);
        if (event.code === 4401) { setAuth("out"); setDashboard(null); setMenu(null); return; }
        if (!received && navigator.onLine) void refresh();
        timer = setTimeout(connect, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 30000);
      };
    }
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      socket?.close();
      setConnected(false);
    };
  }, [auth, refresh]);
  const afterChange = connected ? () => {} : refresh;
  async function logout() {
    setLogoutBusy(true);
    try { await request("staff/logout", "POST", {}); sequence.current++; setAuth("out"); setDashboard(null); setMenu(null); setError(""); setTab("kitchen"); }
    catch (err) { setError(err.message); } finally { setLogoutBusy(false); }
  }
  if (auth === "out") return <main className="st-scope"><Login enter={async () => { setAuth("loading"); await refresh(); }} /></main>;
  if (!dashboard || !menu) return <main className="st-scope st-initial"><Brand />{error ? <><Alert message={error} /><Action onClick={refresh}>ลองอีกครั้ง</Action></> : <p role="status"><Ellipsis /> กำลังโหลดข้อมูลร้าน</p>}</main>;
  return <div className="st-scope st-app"><aside className="st-sidebar"><Brand />
    <nav aria-label="เมนูพนักงาน">{sections.map(([id, label, Icon]) => <button key={id} onClick={() => setTab(id)} aria-current={tab === id ? "page" : undefined}>
      <Icon /><span>{label}</span>{id === "kitchen" && dashboard.orders.filter(order => order.status === "active").length > 0 && <b>{dashboard.orders.filter(order => order.status === "active").length}</b>}</button>)}</nav>
    <button className="st-logout" disabled={logoutBusy} onClick={logout}><LogOut /><span>ออกจากระบบ</span></button></aside>
    <main className="st-work"><header className="st-topbar"><span><Store />{connected ? "รับข้อมูลสด" : "กำลังเชื่อมต่อจอสด…"}</span><button onClick={refresh} title="รีเฟรชข้อมูล" aria-label="รีเฟรชข้อมูล"><RefreshCw />อัปเดต {timeOf(updated)} น.</button></header>
      <section className="st-body"><Alert message={error} />
        {tab === "kitchen" && <Kitchen data={dashboard} menu={menu} refresh={afterChange} />}
        {tab === "tables" && <Tables data={dashboard} refresh={afterChange} />}
        {tab === "inventory" && <Inventory menu={menu} refresh={afterChange} />}
        {tab === "report" && <Dashboard data={dashboard} />}
      </section>
    </main></div>;
}
