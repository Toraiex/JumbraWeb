"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { draftKey, emptyDraft, loadDraft, makeId } from "./customer-model.mjs";

async function request(path, payload) {
  const response = await fetch(path, {
    cache: "no-store",
    credentials: "same-origin",
    signal: AbortSignal.timeout(12000),
    ...(payload ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) } : {}),
  });
  let result;
  try { result = await response.json(); } catch {}
  if (!response.ok || !result) {
    const error = new Error(result?.error || "ยังเชื่อมต่อกับร้านไม่ได้ กรุณาลองอีกครั้ง");
    error.status = response.status;
    throw error;
  }
  return result;
}

export function useCustomer(table) {
  const [menu, setMenu] = useState(null);
  const [menuError, setMenuError] = useState("");
  const [tableState, setTableState] = useState(null);
  const [tableError, setTableError] = useState("");
  const [orders, setOrders] = useState([]);
  const [draft, setDraft] = useState(emptyDraft);
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const state = useRef({ key: null, billId: undefined, draft: emptyDraft(), sending: false });
  const refreshRef = useRef(() => {});

  useEffect(() => {
    let alive = true;
    let menuBusy = false;
    let tableBusy = false;
    let roundEnded = false;
    const tablePath = "/api/tables/" + encodeURIComponent(table);
    async function refreshMenu() {
      if (menuBusy) return;
      menuBusy = true;
      try {
        const result = await request("/api/menu");
        if (alive) { setMenu(result); setMenuError(""); }
      } catch (error) {
        if (alive) setMenuError(error.message);
      } finally { menuBusy = false; }
    }
    async function refreshTable() {
      if (!table || tableBusy || roundEnded) return;
      tableBusy = true;
      try {
        const current = await request(tablePath);
        if (!alive) return;
        const local = state.current;
        if (local.billId !== current.billId) {
          if (local.billId) {
            try { localStorage.removeItem(local.key); } catch {}
            roundEnded = true;
            local.key = null;
            local.billId = null;
            local.draft = emptyDraft();
            setDraft(local.draft);
            setOrders([]);
            setTableState({table, billId:null, ended:true});
            setTableError("");
            setNotice("ปิดบิลรอบนี้แล้ว ขอบคุณที่มาอุดหนุน");
            return;
          }
          local.billId = current.billId;
          local.key = current.billId ? draftKey(table, current.billId) : null;
          local.draft = local.key ? loadDraft(local.key) : emptyDraft();
          setDraft(local.draft);
          setOrders([]);
        }
        setTableState(current);
        if (current.billId) {
          const result = await request(tablePath + "/orders");
          if (!alive) return;
          setOrders(result.orders.filter((order) => order.billId === current.billId));
        }
        setTableError("");
      } catch (error) {
        if (alive) setTableError(error.message);
      } finally { tableBusy = false; }
    }
    function refresh() { void refreshMenu(); void refreshTable(); }
    function onStorage(event) {
      if (event.key && event.key === state.current.key) {
        state.current.draft = loadDraft(event.key);
        setDraft(state.current.draft);
      }
    }
    refreshRef.current = refresh;
    refresh();
    window.addEventListener("online", refresh);
    window.addEventListener("storage", onStorage);
    return () => {
      alive = false;
      window.removeEventListener("online", refresh);
      window.removeEventListener("storage", onStorage);
    };
  }, [table]);

  function save(value, mustPersist = false) {
    const local = state.current;
    if (!local.key) return false;
    try { localStorage.setItem(local.key, JSON.stringify(value)); }
    catch {
      if (mustPersist) { setNotice("กรุณาเปิดพื้นที่จัดเก็บข้อมูลของเบราว์เซอร์ เพื่อให้กดส่งซ้ำได้อย่างปลอดภัย"); return false; }
    }
    local.draft = value;
    setDraft(value);
    return true;
  }

  function update(change) {
    const local = state.current;
    if (!local.key || local.sending || local.draft.pending) return false;
    return save({ ...local.draft, ...change, requestId: makeId() });
  }

  async function submit() {
    const local = state.current;
    if (local.sending || !local.key) return false;
    const key = local.key;
    const current = local.draft;
    const payload = current.pending || {
      billId: local.billId,
      requestId: current.requestId || makeId(),
      nickname: current.nickname.trim(),
      coursePreference: current.coursePreference,
      lines: current.lines.map(({ itemId, optionIds, quantity, note }) => ({ itemId, optionIds, quantity, note })),
    };
    if (!save({ ...current, pending: payload }, true)) return false;
    local.sending = true;
    setSending(true);
    try {
      const result = await request("/api/tables/" + encodeURIComponent(table) + "/orders", payload);
      if (local.key !== key) return false;
      save({ ...emptyDraft(), nickname: payload.nickname });
      setOrders((previous) => [result, ...previous.filter((order) => order.id !== result.id)]);
      setNotice("");
      return true;
    } catch (error) {
      if (local.key === key) {
        const rejected = error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status);
        if (rejected) {
          save({ ...current, pending: null, requestId: makeId() });
          refreshRef.current();
        }
        setNotice(rejected ? error.message : "ยังยืนยันการรับออเดอร์ไม่ได้ กดตรวจสอบและส่งอีกครั้งได้ด้วยเลขคำขอเดิม");
      }
      return false;
    } finally {
      local.sending = false;
      setSending(false);
    }
  }

  const refresh = useCallback(() => refreshRef.current(), []);
  return { menu, menuError, tableState, tableError, orders, draft, sending, notice, setNotice, update, submit, refresh };
}
