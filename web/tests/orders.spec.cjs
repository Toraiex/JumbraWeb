const {test, expect} = require("@playwright/test");
const {randomUUID} = require("node:crypto");

// These tests change availability and close bills. Run against a disposable database only.
test.skip(process.env.E2E_TEST_DATABASE !== "yes", "Use a dedicated test database");

test("kitchen receives orders live and catches up after a disconnect", async ({page, request}) => {
  const table = "/api/staff/tables/3";
  await json(await page.request.post("/api/staff/login", {data: {password: process.env.STAFF_PASSWORD}}));
  await json(await page.request.patch("/api/staff/hours", {data: {category: "savory", mode: "open"}}));
  const previous = await json(await page.request.get(table));
  if (previous.billId) {
    await json(await page.request.post(table + "/checkout", {data: {billId: previous.billId, expectedTotal: previous.total, method: "cash"}}));
  }
  const {billId} = await json(await request.get("/api/tables/3"));
  async function order(nickname) {
    return json(await request.post("/api/tables/3/orders", {data: {
      billId, nickname, requestId: randomUUID(), coursePreference: "savory_first",
      lines: [{itemId: "rice", optionIds: [], quantity: 1, note: ""}]
    }}));
  }

  let active;
  let pauseReconnect = false;
  let resume;
  const gate = new Promise(resolve => { resume = resolve; });
  await page.routeWebSocket("**/api/staff/live", async route => {
    if (pauseReconnect) await gate;
    active = route;
    route.connectToServer();
  });
  await page.goto("/staff");
  const live = page.getByText("รับข้อมูลสด", {exact: true});
  await expect(live).toBeVisible();
  const reads = [];
  page.on("request", req => {
    if (req.method() === "GET" && new URL(req.url()).pathname.startsWith("/api/")) reads.push(req.url());
  });
  await order("ออเดอร์สด");
  await expect(page.getByText("ออเดอร์สด", {exact: true})).toBeVisible();
  await page.clock.install();
  await page.clock.runFor(11000);
  expect(reads).toEqual([]);
  pauseReconnect = true;
  await active.close({code: 1001});
  await expect(live).toBeHidden();
  await order("ระหว่างขาดการเชื่อมต่อ");
  await expect(page.getByText("ระหว่างขาดการเชื่อมต่อ", {exact: true})).toHaveCount(0);
  resume();
  await page.clock.runFor(1500);
  await expect(live).toBeVisible();
  await expect(page.getByText("ระหว่างขาดการเชื่อมต่อ", {exact: true})).toBeVisible();
});

async function json(response) {
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
}

test("two phones, stock conflict, retry, kitchen, cancellation, payment and a new round", async ({browser, request}) => {
  const table = 1;
  const publicPath = "/api/tables/" + table;
  const staffPath = "/api/staff/tables/" + table;
  await json(await request.post("/api/staff/login",{data:{password:process.env.STAFF_PASSWORD}}));
  for (const category of ["savory","dessert"]) {
    await json(await request.patch("/api/staff/hours",{data:{category,mode:"open"}}));
  }
  const existing = await json(await request.get(staffPath));
  if(existing.billId) await json(await request.post(staffPath+"/checkout",{data:{billId:existing.billId,expectedTotal:existing.total,method:"cash"}}));
  const phones = await Promise.all([0,1].map(()=>browser.newContext({baseURL:process.env.E2E_URL || "http://127.0.0.1:3000",viewport:{width:390,height:844},isMobile:true})));
  try {
    const screens = await Promise.all(phones.map(p=>p.newPage()));
    for(const screen of screens){
      await screen.goto("/t/1");
      await expect(screen.getByRole("heading",{level:1})).toBeVisible();
    }
    const [a,b]=phones.map(p=>p.request);
    const {billId}=await json(await a.get(publicPath));
    expect(billId).toBeTruthy();
    expect((await json(await b.get(publicPath))).billId).toBe(billId);
    expect((await json(await request.get(staffPath))).billId).toBeNull();
    expect((await a.get("/api/staff/dashboard")).status()).toBe(401);
    const line=(itemId,options=[])=>({itemId,optionIds:options,quantity:1,note:""});
    const dessert=n=>line("jumba", Array.from({length:n},(_,i)=>"topping-"+i));
    const ticket=(nickname,lines)=>({billId,nickname,requestId:randomUUID(),coursePreference:"dessert_first",lines});
    const send=(client,data)=>client.post(publicPath+"/orders",{data});
    const stock=inStock=>request.patch("/api/staff/stock",{data:{kind:"option",id:"squid",inStock}});
    const first=ticket("มะลิ",[line("basil-seafood",["squid"]),dessert(3)]);
    await json(await stock(false));
    expect((await send(a,first)).ok()).toBeFalsy();
    expect((await json(await a.get(publicPath+"/orders"))).orders).toHaveLength(0);
    expect((await json(await request.get(staffPath))).billId).toBeNull();
    first.lines[0].optionIds=["shrimp"];
    const second=ticket("พลอย",[dessert(4)]);
    const [order,retry,other]=await Promise.all([send(a,first).then(json),send(a,first).then(json),send(b,second).then(json)]);
    expect(retry.id).toBe(order.id);
    expect(order.total).toBe(100);
    expect(other.billId).toBe(order.billId);
    expect(other.total).toBe(45);
    const correction="/api/staff/orders/"+other.id+"/lines/"+other.lines[0].id;
    const edit={...dessert(4),note:"หวานน้อย",reason:"ลูกค้าแจ้งแก้หมายเหตุ"};
    expect((await request.patch(correction,{data:{...edit,reason:""}})).ok()).toBeFalsy();
    await json(await request.patch(correction,{data:edit}));
    expect((await json(await b.get(publicPath+"/orders"))).orders[0].lines[0].note).toBe("หวานน้อย");
    expect((await json(await b.get(publicPath+"/orders"))).orders.map(o=>o.id)).toEqual([other.id]);
    const bill=await json(await request.get(staffPath));
    expect(bill.total).toBe(145);
    expect(bill.orders).toHaveLength(2);
    const path="/api/staff/orders/"+order.id;
    await json(await request.patch(path,{data:{status:"accepted"}}));
    await json(await request.patch(path+"/lines/"+order.lines[1].id,{data:{status:"served"}}));
    await json(await request.patch(path+"/lines/"+order.lines[0].id,{data:{status:"cancelled",reason:"ลูกค้าแจ้งว่ากุ้งหมด"}}));
    const privateOrder=(await json(await a.get(publicPath+"/orders"))).orders[0];
    expect(privateOrder.lines.map(l=>l.status)).toEqual(["cancelled","served"]);
    expect(privateOrder.total).toBe(40);
    const adjusted=await json(await request.get(staffPath));
    expect(adjusted.total).toBe(85);
    expect(adjusted.audit.some(a=>a.reason==="ลูกค้าแจ้งว่ากุ้งหมด")).toBeTruthy();
    expect(adjusted.audit.some(a=>a.action==="edited" && a.before.note==="" && a.after.note==="หวานน้อย")).toBeTruthy();
    const pay=expectedTotal=>request.post(staffPath+"/checkout",{data:{billId,expectedTotal,method:"cash"}});
    expect((await pay(145)).ok()).toBeFalsy();
    const before=await json(await request.get("/api/staff/dashboard"));
    await json(await pay(85));
    const after=await json(await request.get("/api/staff/dashboard"));
    expect(after.sales-before.sales).toBe(85);
    expect(after.closedBills-before.closedBills).toBe(1);
    expect(after.cancelReasons.some(c=>c.name==="ข้าวกะเพรา กุ้ง / หมึก" && c.table===1)).toBeTruthy();
    const nextRound=await json(await b.get(publicPath));
    expect(nextRound.billId).not.toBe(billId);
    expect((await send(a,{...first,requestId:randomUUID()})).ok()).toBeFalsy();
    expect((await json(await request.get(staffPath))).billId).toBeNull();
    const nextOrder=await json(await send(b,{...second,billId:nextRound.billId,requestId:randomUUID()}));
    expect(nextOrder.billId).toBe(nextRound.billId);
    expect((await send(a,{...first,requestId:randomUUID()})).status()).toBe(409);
    expect((await json(await a.get(publicPath+"/orders"))).orders).toHaveLength(0);
  } finally {
    await request.patch("/api/staff/stock",{data:{kind:"option",id:"squid",inStock:true}});
    await Promise.all(phones.map(p=>p.close()));
  }
});

test("customer recovers a lost confirmation without polling for kitchen status",async({page,request,browser})=>{
  const table="/api/staff/tables/2";
  await json(await request.post("/api/staff/login",{data:{password:process.env.STAFF_PASSWORD}}));
  const existing=await json(await request.get(table));
  if(existing.billId) await json(await request.post(table+"/checkout",{data:{billId:existing.billId,expectedTotal:existing.total,method:"cash"}}));
  for(const category of ["dessert","savory"]) await json(await request.patch("/api/staff/hours",{data:{category,mode:"open"}}));
  await page.setViewportSize({width:390,height:844});
  await page.goto("/t/2");
  await expect(page.getByText("พร้อมรับออเดอร์",{exact:true})).toBeVisible();
  const add=async name=>{
    await page.getByRole("searchbox").fill(name);
    await page.getByRole("button",{name:new RegExp("^"+name+" ")}).click();
    await page.getByRole("button",{name:/เพิ่มลงตะกร้า/}).click();
  };
  await add("ข้าวเปล่า");
  await add("จ้ำบ๊ะ");
  await page.getByRole("button",{name:"ตะกร้า 2 รายการ"}).click();
  await expect(page.getByRole("button",{name:"อาหารคาวก่อน"})).toHaveAttribute("aria-pressed","true");
  await page.getByRole("button",{name:"ของหวานก่อน",exact:true}).click();
  await page.getByPlaceholder("ชื่อเล่นของคุณ").fill("นิด");
  await page.route("**/api/tables/2/orders",async route=>{
    if(route.request().method()!=="POST") return route.continue();
    const result=await route.fetch(); expect(result.ok()).toBeTruthy();
    await route.abort("failed"); // The server committed but the phone never received confirmation.
  });
  await page.getByRole("button",{name:"ยืนยันส่งออเดอร์"}).click();
  await expect(page.getByRole("button",{name:"ตรวจสอบและส่งอีกครั้ง"})).toBeEnabled();
  await page.unroute("**/api/tables/2/orders");
  await page.reload();
  await page.getByRole("button",{name:"ตะกร้า 2 รายการ"}).click();
  await page.getByRole("button",{name:"ตรวจสอบและส่งอีกครั้ง"}).click();
  await expect(page.getByRole("dialog").getByText("สั่งอาหารแล้ว",{exact:true})).toBeVisible();
  const idleReads = [];
  page.on("request", req => {
    if (req.method() === "GET" && new URL(req.url()).pathname.startsWith("/api/")) idleReads.push(req.url());
  });
  await page.clock.install();
  await page.clock.runFor(15000);
  expect(idleReads).toEqual([]);
  await page.getByRole("button",{name:"ปิดหน้าต่าง"}).click();
  const bill=await json(await request.get(table));
  expect(bill.orders).toHaveLength(1);
  expect(bill.total).toBe(50);
  const staff=await browser.newPage({baseURL:process.env.E2E_URL||"http://127.0.0.1:3000"});
  try{
    await staff.goto("/staff");
    await staff.getByLabel("รหัสผ่านพนักงาน").fill(process.env.STAFF_PASSWORD);
    await staff.getByRole("button",{name:"เข้าสู่ระบบ",exact:true}).click();
    const ticket=staff.locator("article").filter({has:staff.getByRole("heading",{name:"โต๊ะ 2",exact:true})});
    await expect(ticket).toContainText("ของหวานก่อน");
    await ticket.getByRole("button",{name:"รับออเดอร์",exact:true}).click();
    await expect(page.getByRole("status").filter({hasText:"สั่งอาหารแล้ว"})).toBeVisible();
    await expect(page.getByText("ร้านรับออเดอร์แล้ว",{exact:true})).toHaveCount(0);
    await ticket.getByRole("button",{name:"เสิร์ฟแล้ว",exact:true}).first().click();
    await expect(ticket.getByText("เสิร์ฟแล้ว",{exact:true}).first()).toBeVisible();
    await staff.getByRole("button",{name:"โต๊ะและบิล"}).click();
    await staff.getByRole("button",{name:/โต๊ะ 2 .*ออเดอร์/}).click();
    await staff.getByRole("button",{name:"QR โต๊ะ"}).click();
    await expect(staff.getByRole("img",{name:"QR สั่งอาหารโต๊ะ 2"})).toBeVisible();
    await staff.keyboard.press("Escape");
    await staff.getByRole("button",{name:"รับชำระและปิดบิล"}).click();
    await staff.getByRole("button",{name:"ได้รับเงินแล้ว ยืนยันปิดบิล"}).click();
    await expect(staff.getByRole("status")).toContainText("รับชำระ ฿50");
    await page.getByRole("button",{name:"ออเดอร์ของฉัน",exact:true}).filter({visible:true}).first().click();
    await expect(page.getByText(/ปิดบิลแล้ว · สแกน QR/)).toBeVisible({timeout:15000});
  } finally {await staff.close();}
});
