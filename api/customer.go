package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/jmoiron/sqlx"
)

type orderingRound struct {
	ID   string
	Open bool
}

func tableRound(tx *sqlx.Tx, table int) (orderingRound, error) {
	var round orderingRound
	err := tx.Get(&round, `SELECT coalesce(b.id,t.next_bill_id) AS id, b.id IS NOT NULL AS open
		FROM dining_tables t LEFT JOIN bills b ON b.table_number=t.number AND b.closed_at IS NULL
		WHERE t.number=$1`, table)
	return round, err
}

func (s *server) tableInfo(c *fiber.Ctx) error {
	n, err := s.table(c)
	if err != nil {
		return err
	}
	s.browser(c)
	return s.snapshot(c, func(tx *sqlx.Tx) (any, error) {
		round, err := tableRound(tx, n)
		return fiber.Map{"table": n, "billId": round.ID}, err
	})
}
func (s *server) history(c *fiber.Ctx) error {
	n, err := s.table(c)
	if err != nil {
		return err
	}
	browser := s.browser(c)
	return s.snapshot(c, func(tx *sqlx.Tx) (any, error) {
		orders, err := getOrders(tx, "WHERE b.table_number=$1 AND b.closed_at IS NULL AND o.browser_id=$2", n, browser)
		return fiber.Map{"orders": orders}, err
	})
}

type orderInput struct {
	BillID           string      `json:"billId"`
	Nickname         string      `json:"nickname"`
	RequestID        string      `json:"requestId"`
	CoursePreference string      `json:"coursePreference"`
	Lines            []LineInput `json:"lines"`
}

func (s *server) submit(c *fiber.Ctx) error {
	n, err := s.table(c)
	if err != nil {
		return err
	}
	var req orderInput
	if err = readJSON(c, &req); err != nil {
		return err
	}
	req.Nickname = strings.TrimSpace(req.Nickname)
	if !trimmed(req.Nickname, 50) || !trimmed(req.RequestID, 128) || len(req.Lines) < 1 || len(req.Lines) > 100 {
		return fiber.NewError(400, "กรุณาระบุชื่อและตรวจสอบรายการสั่ง")
	}
	if req.BillID == "" {
		return fiber.NewError(409, "กรุณาสแกน QR ประจำโต๊ะอีกครั้ง")
	}
	if len(c.Cookies("jumbra_guest")) != 48 {
		return fiber.NewError(409, "กรุณาเปิดหน้าโต๊ะอีกครั้ง")
	}
	browser := s.browser(c)
	body, _ := json.Marshal(req)
	fingerprint := digest(body)
	return s.transaction(c, func(tx *sqlx.Tx) (any, error) {
		if err := lockTable(tx, n); err != nil {
			return nil, err
		}
		var prior struct {
			ID, Hash    string
			TableNumber int `db:"table_number"`
		}
		err := tx.Get(&prior, `SELECT o.id,request_hash AS hash,b.table_number FROM orders o JOIN bills b ON b.id=o.bill_id WHERE browser_id=$1 AND request_id=$2`, browser, req.RequestID)
		if err == nil {
			if prior.Hash != fingerprint || prior.TableNumber != n {
				return nil, fiber.NewError(409, "รหัสคำสั่งซ้ำกับรายการอื่น")
			}
			return getOrder(tx, prior.ID)
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
		round, err := tableRound(tx, n)
		if err != nil {
			return nil, err
		}
		if round.ID != req.BillID {
			return nil, fiber.NewError(409, "รอบบิลเปลี่ยนแล้ว กรุณาตรวจสอบโต๊ะอีกครั้ง")
		}
		if _, err = tx.Exec("SELECT pg_advisory_xact_lock_shared(760011)"); err != nil {
			return nil, err
		}
		now := time.Now()
		menu, err := loadMenu(tx, now)
		if err != nil {
			return nil, err
		}
		lines := make([]Line, 0, len(req.Lines))
		for _, input := range req.Lines {
			line, err := menu.quote(input)
			if err != nil {
				return nil, fiber.NewError(409, err.Error())
			}
			line.ID = token()
			lines = append(lines, line)
		}
		if !validatePreference(lines, req.CoursePreference) {
			return nil, fiber.NewError(400, "กรุณาเลือกลำดับการเสิร์ฟอาหาร")
		}
		if !round.Open {
			if _, err = tx.Exec("INSERT INTO bills(id,table_number) VALUES($1,$2)", round.ID, n); err != nil {
				return nil, err
			}
			if _, err = tx.Exec("UPDATE dining_tables SET next_bill_id=DEFAULT WHERE number=$1", n); err != nil {
				return nil, err
			}
			if err = audit(tx, round.ID, "", "", "open", "", nil, nil); err != nil {
				return nil, err
			}
		}
		id := token()
		_, err = tx.Exec(`INSERT INTO orders(id,bill_id,browser_id,request_id,request_hash,nickname,course_preference,business_day) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, id, round.ID, browser, req.RequestID, fingerprint, req.Nickname, req.CoursePreference, businessDay(now))
		if err != nil {
			return nil, err
		}
		for pos, line := range lines {
			if err := writeLine(tx, id, pos, line); err != nil {
				return nil, err
			}
		}
		return getOrder(tx, id)
	})
}
