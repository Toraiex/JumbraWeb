package main

import (
	"slices"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/jmoiron/sqlx"
)

func (s *server) checkout(c *fiber.Ctx) error {
	n, err := s.table(c)
	if err != nil {
		return err
	}
	var req struct {
		BillID        string `json:"billId"`
		ExpectedTotal *int   `json:"expectedTotal"`
		Method        string `json:"method"`
	}
	if err = readJSON(c, &req); err != nil {
		return err
	}
	if req.Method == "" {
		req.Method = "cash"
	}
	if req.ExpectedTotal == nil || req.BillID == "" || !slices.Contains([]string{"cash", "transfer"}, req.Method) {
		return fiber.NewError(400, "กรุณาตรวจสอบบิล ยอดรวม และวิธีชำระเงิน")
	}
	return s.transaction(c, func(tx *sqlx.Tx) (any, error) {
		if err := lockTable(tx, n); err != nil {
			return nil, err
		}
		bill, err := currentBill(tx, n)
		if err != nil {
			return nil, err
		}
		if bill == nil || *bill != req.BillID {
			return nil, fiber.NewError(409, "บิลนี้ปิดแล้ว หรือโต๊ะเปิดบิลรอบใหม่แล้ว")
		}
		total, err := billTotal(tx, *bill)
		if err != nil {
			return nil, err
		}
		if total != *req.ExpectedTotal {
			return nil, fiber.NewError(409, "ยอดรวมเปลี่ยนแล้ว กรุณาตรวจสอบอีกครั้ง")
		}
		_, err = tx.Exec("UPDATE bills SET closed_at=now(), paid_total=$1,payment_method=$2,paid_day=$3 WHERE id=$4", total, req.Method, businessDay(time.Now()), *bill)
		if err != nil {
			return nil, err
		}
		result := fiber.Map{"billId": *bill, "total": total, "method": req.Method}
		return result, audit(tx, *bill, "", "", "checkout", "", nil, result)
	})
}

func (s *server) changeOrder(c *fiber.Ctx) error {
	var req struct{ Reason, Status string }
	if err := readJSON(c, &req); err != nil {
		return err
	}
	req.Reason = strings.TrimSpace(req.Reason)
	if !slices.Contains([]string{"accepted", "cancelled"}, req.Status) || (req.Status == "cancelled" && !trimmed(req.Reason, 240)) {
		return fiber.NewError(400, "กรุณาระบุสถานะและเหตุผลการยกเลิก")
	}
	return s.transaction(c, func(tx *sqlx.Tx) (any, error) {
		before, err := lockedOrder(tx, c.Params("id"))
		if err != nil {
			return nil, err
		}
		if before.Status == req.Status {
			return before, nil
		}
		if before.Status == "cancelled" {
			return nil, fiber.NewError(409, "ออเดอร์ถูกยกเลิกแล้ว")
		}
		if req.Status == "cancelled" {
			if _, err = tx.Exec("UPDATE order_lines SET status='cancelled',reason=$1 WHERE order_id=$2 AND status<>'cancelled'", req.Reason, before.ID); err != nil {
				return nil, err
			}
		}
		if _, err = tx.Exec("UPDATE orders SET status=$1,reason=$2 WHERE id=$3", req.Status, req.Reason, before.ID); err != nil {
			return nil, err
		}
		after, err := getOrder(tx, before.ID)
		if err != nil {
			return nil, err
		}
		return after, audit(tx, before.BillID, before.ID, "", req.Status, req.Reason, before, after)
	})
}
func (s *server) changeLine(c *fiber.Ctx) error {
	var req struct {
		LineInput
		Reason, Status string
	}
	if err := readJSON(c, &req); err != nil {
		return err
	}
	req.Reason = strings.TrimSpace(req.Reason)
	if !slices.Contains([]string{"", "served", "cancelled"}, req.Status) || (req.Status != "served" && !trimmed(req.Reason, 240)) {
		return fiber.NewError(400, "กรุณาระบุเหตุผลสำหรับการแก้ไขหรือยกเลิก")
	}
	return s.transaction(c, func(tx *sqlx.Tx) (any, error) {
		order, err := lockedOrder(tx, c.Params("id"))
		if err != nil {
			return nil, err
		}
		var before Line
		pos := -1
		for i, l := range order.Lines {
			if l.ID == c.Params("lineId") {
				before = l
				pos = i
				break
			}
		}
		if pos < 0 {
			return nil, fiber.NewError(404, "ไม่พบรายการนี้")
		}
		if req.Status != "" && before.Status == req.Status {
			return order, nil
		}
		if before.Status == "cancelled" || order.Status == "cancelled" {
			return nil, fiber.NewError(409, "รายการถูกยกเลิกแล้ว")
		}
		action := req.Status
		if req.Status != "" {
			_, err = tx.Exec("UPDATE order_lines SET status=$1,reason=$2 WHERE id=$3", req.Status, req.Reason, before.ID)
		} else {
			action = "edited"
			var after Line
			// Retain the original sale price when correcting quantity or notes, even after kitchen closing.
			if before.ItemID == req.ItemID && sameOptions(before.OptionIDs, req.OptionIDs) {
				if req.Quantity < 1 || req.Quantity > 99 || len([]rune(req.Note)) > 240 {
					return nil, fiber.NewError(400, "กรุณาตรวจสอบจำนวนและหมายเหตุ")
				}
				after = before
				after.Quantity = req.Quantity
				after.Note = strings.TrimSpace(req.Note)
			} else {
				if _, err = tx.Exec("SELECT pg_advisory_xact_lock_shared(760011)"); err != nil {
					return nil, err
				}
				menu, e := loadMenu(tx, time.Now())
				if e != nil {
					return nil, e
				}
				after, e = menu.quote(req.LineInput)
				if e != nil {
					return nil, fiber.NewError(409, e.Error())
				}
			}
			after.ID = before.ID
			err = writeLine(tx, order.ID, pos, after)
		}
		if err != nil {
			return nil, err
		}
		if req.Status == "cancelled" {
			_, err = tx.Exec("UPDATE orders SET status='cancelled',reason=$2 WHERE id=$1 AND NOT EXISTS(SELECT 1 FROM order_lines WHERE order_id=$1 AND status<>'cancelled')", order.ID, req.Reason)
			if err != nil {
				return nil, err
			}
		}
		updated, err := getOrder(tx, order.ID)
		if err != nil {
			return nil, err
		}
		return updated, audit(tx, order.BillID, order.ID, before.ID, action, req.Reason, before, updated.Lines[pos])
	})
}
func sameOptions(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	x, y := slices.Clone(a), slices.Clone(b)
	slices.Sort(x)
	slices.Sort(y)
	return slices.Equal(x, y)
}
func (s *server) configure(c *fiber.Ctx) error {
	var req struct {
		Kind, ID, Category, Mode string
		InStock                  *bool
		Price                    *int
	}
	if err := readJSON(c, &req); err != nil {
		return err
	}
	return s.transaction(c, func(tx *sqlx.Tx) (any, error) {
		if _, err := tx.Exec("SELECT pg_advisory_xact_lock(760011)"); err != nil {
			return nil, err
		}
		now := time.Now()
		menu, err := loadMenu(tx, now)
		if err != nil {
			return nil, err
		}
		switch c.Path() {
		case "/api/staff/stock":
			_, itemOK := menu.items[req.ID]
			_, optionOK := menu.options[req.ID]
			if req.InStock == nil || !((req.Kind == "item" && itemOK) || (req.Kind == "option" && optionOK)) {
				return nil, fiber.NewError(400, "ไม่พบสินค้าหรือตัวเลือก")
			}
			_, err = tx.Exec("INSERT INTO stock(kind,id,in_stock) VALUES($1,$2,$3) ON CONFLICT(kind,id) DO UPDATE SET in_stock=excluded.in_stock", req.Kind, req.ID, *req.InStock)
		case "/api/staff/prices":
			_, ok := menu.options[req.ID]
			if !ok || req.Price == nil || *req.Price < 0 || *req.Price > 10000 {
				return nil, fiber.NewError(400, "กรุณาตรวจสอบตัวเลือกและราคา")
			}
			_, err = tx.Exec("INSERT INTO option_prices(id,price) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET price=excluded.price", req.ID, *req.Price)
		case "/api/staff/hours":
			if !slices.Contains(categories, req.Category) || !slices.Contains([]string{"open", "closed", "auto"}, req.Mode) {
				return nil, fiber.NewError(400, "กรุณาตรวจสอบหมวดหมู่และช่วงเวลา")
			}
			_, err = tx.Exec("INSERT INTO hours_overrides(business_day,category,mode) VALUES($1,$2,$3) ON CONFLICT(business_day,category) DO UPDATE SET mode=excluded.mode", businessDay(now), req.Category, req.Mode)
		}
		if err != nil {
			return nil, err
		}
		return fiber.Map{"ok": true}, nil
	})
}
