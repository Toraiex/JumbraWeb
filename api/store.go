package main

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/jmoiron/sqlx"
	_ "github.com/lib/pq"
)

//go:embed schema.sql
var schema string

//go:embed menu.json
var menuJSON []byte

type server struct {
	live       kitchenEvents
	db         *sqlx.DB
	password   string
	tableCount int
	secure     bool
}

func token() string {
	var b [24]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b[:])
}
func digest(data []byte) string { sum := sha256.Sum256(data); return hex.EncodeToString(sum[:]) }

func (s *server) init() error {
	tx, err := s.db.Beginx()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec("SELECT pg_advisory_xact_lock(760010)"); err != nil {
		return err
	}
	if _, err = tx.Exec(schema); err != nil {
		return err
	}
	if _, err = tx.Exec("INSERT INTO dining_tables(number) SELECT generate_series(1,$1::integer) ON CONFLICT DO NOTHING", s.tableCount); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *server) transaction(c *fiber.Ctx, work func(*sqlx.Tx) (any, error)) error {
	tx, err := s.db.Beginx()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec("SET LOCAL statement_timeout = '8s'"); err != nil {
		return err
	}
	result, err := work(tx)
	if err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	s.live.notify()
	return c.JSON(result)
}
func (s *server) snapshot(c *fiber.Ctx, work func(*sqlx.Tx) (any, error)) error {
	tx, err := s.db.BeginTxx(c.UserContext(), &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	if err != nil {
		return err
	}
	defer tx.Rollback()
	result, err := work(tx)
	if err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	return c.JSON(result)
}

func loadMenu(tx *sqlx.Tx, now time.Time) (Catalog, error) {
	var m Catalog
	if err := json.Unmarshal(menuJSON, &m); err != nil {
		return m, err
	}
	stockRows := []struct {
		Kind, ID string
		InStock  bool `db:"in_stock"`
	}{}
	if err := tx.Select(&stockRows, "SELECT kind,id,in_stock FROM stock"); err != nil {
		return m, err
	}
	stocks := map[string]bool{}
	for _, r := range stockRows {
		stocks[r.Kind+":"+r.ID] = r.InStock
	}
	priceRows := []struct {
		ID    string
		Price int
	}{}
	if err := tx.Select(&priceRows, "SELECT id,price FROM option_prices"); err != nil {
		return m, err
	}
	prices := map[string]int{}
	for _, r := range priceRows {
		prices[r.ID] = r.Price
	}
	modeRows := []struct{ Category, Mode string }{}
	if err := tx.Select(&modeRows, "SELECT category,mode FROM hours_overrides WHERE business_day=$1", businessDay(now)); err != nil {
		return m, err
	}
	modes := map[string]string{}
	for _, r := range modeRows {
		modes[r.Category] = r.Mode
	}
	m.prepare(now, stocks, prices, modes)
	return m, nil
}

func (s *server) table(c *fiber.Ctx) (int, error) {
	n, err := c.ParamsInt("table")
	if err != nil || n < 1 || n > s.tableCount {
		return 0, fiber.NewError(404, "ไม่พบโต๊ะนี้")
	}
	return n, nil
}
func lockTable(tx *sqlx.Tx, table int) error {
	var n int
	return tx.Get(&n, "SELECT number FROM dining_tables WHERE number=$1 FOR UPDATE", table)
}
func currentBill(tx *sqlx.Tx, table int) (*string, error) {
	var id string
	err := tx.Get(&id, "SELECT id FROM bills WHERE table_number=$1 AND closed_at IS NULL", table)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &id, nil
}

const orderSelect = `SELECT jsonb_build_object(
 'id',o.id,'billId',o.bill_id,'table',b.table_number,'nickname',o.nickname,
 'createdAt',o.created_at,'status',o.status,'coursePreference',o.course_preference,
 'reason',o.reason,'total',coalesce(lines.total,0),'lines',coalesce(lines.body,'[]'::jsonb)
) FROM orders o JOIN bills b ON b.id=o.bill_id
LEFT JOIN LATERAL (
 SELECT sum(quantity::bigint*unit_price) FILTER (WHERE status<>'cancelled') AS total,
 jsonb_agg(jsonb_build_object(
 'id',id,'itemId',item_id,'name',name,'category',category,'optionIds',option_ids,'optionNames',option_names,
 'quantity',quantity,'note',note,'unitPrice',unit_price,'status',status,'reason',reason
 ) ORDER BY position) AS body FROM order_lines WHERE order_id=o.id
) lines ON true `

func getOrders(tx *sqlx.Tx, where string, args ...any) ([]Order, error) {
	var data [][]byte
	if err := tx.Select(&data, orderSelect+where+" ORDER BY o.created_at DESC,o.id", args...); err != nil {
		return nil, err
	}
	orders := make([]Order, 0, len(data))
	for _, b := range data {
		var o Order
		if err := json.Unmarshal(b, &o); err != nil {
			return nil, err
		}
		orders = append(orders, o)
	}
	return orders, nil
}
func getOrder(tx *sqlx.Tx, id string) (Order, error) {
	all, err := getOrders(tx, " WHERE o.id=$1", id)
	if err != nil {
		return Order{}, err
	}
	if len(all) == 0 {
		return Order{}, fiber.NewError(404, "ไม่พบออเดอร์")
	}
	return all[0], nil
}
func billTotal(tx *sqlx.Tx, id string) (int, error) {
	var total int
	err := tx.Get(&total, `SELECT coalesce(sum(l.quantity::bigint*l.unit_price),0) FROM order_lines l JOIN orders o ON o.id=l.order_id WHERE o.bill_id=$1 AND l.status<>'cancelled'`, id)
	return total, err
}
func writeLine(tx *sqlx.Tx, orderID string, pos int, line Line) error {
	ids, err := json.Marshal(line.OptionIDs)
	if err != nil {
		return err
	}
	names, err := json.Marshal(line.OptionNames)
	if err != nil {
		return err
	}
	_, err = tx.Exec(`INSERT INTO order_lines(id,order_id,position,item_id,name,category,option_ids,option_names,quantity,unit_price,note)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
 ON CONFLICT(id) DO UPDATE SET item_id=excluded.item_id,name=excluded.name,category=excluded.category,option_ids=excluded.option_ids,
 option_names=excluded.option_names,quantity=excluded.quantity,unit_price=excluded.unit_price,note=excluded.note`,
		line.ID, orderID, pos, line.ItemID, line.Name, line.Category, string(ids), string(names), line.Quantity, line.UnitPrice, line.Note)
	return err
}
func audit(tx *sqlx.Tx, billID, orderID, lineID, action, reason string, before, after any) error {
	a, err := json.Marshal(before)
	if err != nil {
		return err
	}
	b, err := json.Marshal(after)
	if err != nil {
		return err
	}
	_, err = tx.Exec("INSERT INTO audit_log(bill_id,order_id,line_id,action,reason,before_state,after_state,business_day) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
		billID, orderID, lineID, action, reason, string(a), string(b), businessDay(time.Now()))
	return err
}
func lockedOrder(tx *sqlx.Tx, id string) (Order, error) {
	var table int
	err := tx.Get(&table, "SELECT b.table_number FROM bills b JOIN orders o ON o.bill_id=b.id WHERE o.id=$1", id)
	if errors.Is(err, sql.ErrNoRows) {
		return Order{}, fiber.NewError(404, "ไม่พบออเดอร์")
	}
	if err != nil {
		return Order{}, err
	}
	if err = lockTable(tx, table); err != nil {
		return Order{}, err
	}
	order, err := getOrder(tx, id)
	if err != nil {
		return order, err
	}
	bill, err := currentBill(tx, table)
	if err != nil {
		return order, err
	}
	if bill == nil || *bill != order.BillID {
		return order, fiber.NewError(409, "ปิดบิลแล้ว")
	}
	return order, nil
}

func validateCatalog() error {
	var m Catalog
	if err := json.Unmarshal(menuJSON, &m); err != nil {
		return err
	}
	if len(m.Items) == 0 || len(m.Options) == 0 {
		return fmt.Errorf("catalog is empty")
	}
	return nil
}
