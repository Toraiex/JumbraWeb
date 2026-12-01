package main

import (
	"encoding/json"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/jmoiron/sqlx"
)

type tableSummary struct {
	Table      int     `db:"table_number" json:"table"`
	BillID     *string `db:"bill_id" json:"billId"`
	Total      int     `json:"total"`
	OrderCount int     `db:"order_count" json:"orderCount"`
}
type auditRecord struct {
	CreatedAt time.Time       `db:"created_at" json:"createdAt"`
	OrderID   string          `db:"order_id" json:"orderId"`
	LineID    string          `db:"line_id" json:"lineId"`
	Action    string          `json:"action"`
	Reason    string          `json:"reason"`
	Before    json.RawMessage `db:"before_state" json:"before"`
	After     json.RawMessage `db:"after_state" json:"after"`
}

func (s *server) staffTable(c *fiber.Ctx) error {
	n, err := s.table(c)
	if err != nil {
		return err
	}
	return s.snapshot(c, func(tx *sqlx.Tx) (any, error) {
		bill, err := currentBill(tx, n)
		if err != nil {
			return nil, err
		}
		orders := []Order{}
		history := []auditRecord{}
		total := 0
		if bill != nil {
			orders, err = getOrders(tx, "WHERE o.bill_id=$1", *bill)
			if err != nil {
				return nil, err
			}
			for _, order := range orders {
				total += order.Total
			}
			if err = tx.Select(&history, "SELECT created_at,order_id,line_id,action,reason,before_state,after_state FROM audit_log WHERE bill_id=$1 ORDER BY id DESC", *bill); err != nil {
				return nil, err
			}
		}
		return fiber.Map{"table": n, "billId": bill, "total": total, "orders": orders, "audit": history}, nil
	})
}
func (s *server) dashboard(c *fiber.Ctx) error {
	return s.snapshot(c, func(tx *sqlx.Tx) (any, error) {
		menu, err := loadMenu(tx, time.Now())
		if err != nil {
			return nil, err
		}
		return s.dashboardData(tx, menu)
	})
}
func (s *server) dashboardData(tx *sqlx.Tx, menu Catalog) (any, error) {
	day := menu.BusinessDate
	tables := []tableSummary{}
	err := tx.Select(&tables, `SELECT t.number AS table_number,b.id AS bill_id,
    coalesce(sum(l.unit_price::bigint*l.quantity) FILTER (WHERE l.status<>'cancelled'),0) AS total,
    count(DISTINCT o.id) AS order_count FROM dining_tables t
    LEFT JOIN bills b ON b.table_number=t.number AND b.closed_at IS NULL
    LEFT JOIN orders o ON o.bill_id=b.id LEFT JOIN order_lines l ON l.order_id=o.id
    WHERE t.number<=$1 GROUP BY t.number,b.id ORDER BY t.number`, s.tableCount)
	if err != nil {
		return nil, err
	}
	open, unpaid := 0, 0
	for _, table := range tables {
		if table.BillID != nil {
			open++
			unpaid += table.Total
		}
	}
	var paid struct{ Sales, Closed int }
	if err = tx.Get(&paid, "SELECT coalesce(sum(paid_total),0) AS sales,count(*) AS closed FROM bills WHERE paid_day=$1", day); err != nil {
		return nil, err
	}
	orders, err := getOrders(tx, "WHERE o.business_day=$1 OR b.closed_at IS NULL", day)
	if err != nil {
		return nil, err
	}
	type bestseller struct {
		Name     string `json:"name"`
		Quantity int    `json:"quantity"`
	}
	best := []bestseller{}
	if err = tx.Select(&best, `SELECT l.name,sum(l.quantity) AS quantity FROM order_lines l JOIN orders o ON o.id=l.order_id WHERE o.business_day=$1 AND l.status<>'cancelled' GROUP BY l.item_id,l.name ORDER BY quantity DESC,l.name LIMIT 10`, day); err != nil {
		return nil, err
	}
	type reasonCount struct {
		ID     int64  `json:"id"`
		Table  int    `db:"table_number" json:"table"`
		Name   string `json:"name"`
		Reason string `json:"reason"`
		Count  int    `json:"count"`
	}
	reasons := []reasonCount{}
	if err = tx.Select(&reasons, `SELECT a.id,b.table_number,
            coalesce(a.before_state->>'name','ทั้งออเดอร์') AS name,
            a.reason,coalesce((a.before_state->>'quantity')::integer,1) AS count
            FROM audit_log a JOIN bills b ON b.id=a.bill_id
            WHERE a.business_day=$1 AND a.action='cancelled' ORDER BY a.id DESC`, day); err != nil {
		return nil, err
	}
	cancellations := 0
	for _, r := range reasons {
		cancellations += r.Count
	}
	return fiber.Map{"businessDate": day, "sales": paid.Sales, "unpaid": unpaid, "closedBills": paid.Closed, "openBills": open, "orders": orders, "tables": tables, "hours": menu.Hours, "cancellations": cancellations, "cancelReasons": reasons, "bestsellers": best}, nil
}
