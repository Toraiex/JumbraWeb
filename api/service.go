package main

import (
	"errors"
	"slices"
	"strings"
	"time"
	_ "time/tzdata"
	"unicode/utf8"
)

type Group struct {
	Name     string   `json:"name"`
	Options  []string `json:"options"`
	Min      int      `json:"min"`
	Max      int      `json:"max"`
	Included int      `json:"included"`
	Extra    int      `json:"extra"`
}
type Item struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Category  string   `json:"category"`
	Price     int      `json:"price"`
	Groups    []Group  `json:"groups"`
	Requires  []string `json:"requires"`
	InStock   bool     `json:"inStock"`
	Available bool     `json:"available"`
}
type Option struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Price     *int   `json:"price"`
	InStock   bool   `json:"inStock"`
	Available bool   `json:"available"`
}
type Catalog struct {
	Items        []Item         `json:"items"`
	Options      []Option       `json:"options"`
	Hours        map[string]any `json:"hours"`
	BusinessDate string         `json:"businessDate"`
	items        map[string]Item
	options      map[string]Option
}
type LineInput struct {
	ItemID    string   `json:"itemId"`
	OptionIDs []string `json:"optionIds"`
	Quantity  int      `json:"quantity"`
	Note      string   `json:"note"`
}
type Line struct {
	LineInput
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Category    string   `json:"category"`
	UnitPrice   int      `json:"unitPrice"`
	OptionNames []string `json:"optionNames"`
	Status      string   `json:"status"`
	Reason      string   `json:"reason"`
}
type Order struct {
	ID               string    `json:"id"`
	BillID           string    `json:"billId"`
	Table            int       `json:"table"`
	Nickname         string    `json:"nickname"`
	CreatedAt        time.Time `json:"createdAt"`
	Status           string    `json:"status"`
	CoursePreference string    `json:"coursePreference"`
	Total            int       `json:"total"`
	Reason           string    `json:"reason"`
	Lines            []Line    `json:"lines"`
}

var bangkok = func() *time.Location {
	loc, err := time.LoadLocation("Asia/Bangkok")
	if err != nil {
		panic(err)
	}
	return loc
}()
var categories = []string{"savory", "dessert", "drink"}

func businessDay(now time.Time) string {
	return now.In(bangkok).Add(-6 * time.Hour).Format(time.DateOnly)
}
func categoryOpen(category string, now time.Time, modes map[string]string) bool {
	switch modes[category] {
	case "open":
		return true
	case "closed":
		return false
	}
	hour := now.In(bangkok).Hour()
	if category == "savory" {
		return hour >= 18 && hour < 23
	}
	return hour >= 18 || hour < 1
}
func (m *Catalog) prepare(now time.Time, stock map[string]bool, prices map[string]int, modes map[string]string) {
	m.BusinessDate = businessDay(now)
	overrides := map[string]string{}
	m.Hours = map[string]any{"overrides": overrides}
	for _, cat := range categories {
		m.Hours[cat] = categoryOpen(cat, now, modes)
		overrides[cat] = modes[cat]
		if overrides[cat] == "" {
			overrides[cat] = "auto"
		}
	}
	m.options = make(map[string]Option, len(m.Options))
	for i, o := range m.Options {
		available, has := stock["option:"+o.ID]
		o.InStock = !has || available
		if price, ok := prices[o.ID]; ok {
			o.Price = &price
		}
		o.Available = o.InStock && o.Price != nil
		m.Options[i] = o
		m.options[o.ID] = o
	}
	m.items = make(map[string]Item, len(m.Items))
	for i, item := range m.Items {
		available, has := stock["item:"+item.ID]
		item.InStock = !has || available
		item.Available = item.InStock && categoryOpen(item.Category, now, modes)
		for _, id := range item.Requires {
			if !m.options[id].InStock {
				item.Available = false
			}
		}
		for _, g := range item.Groups {
			count := 0
			for _, id := range g.Options {
				if m.options[id].Available {
					count++
				}
			}
			if count < g.Min {
				item.Available = false
			}
		}
		m.Items[i] = item
		m.items[item.ID] = item
	}
}

func (m Catalog) quote(req LineInput) (Line, error) {
	item, ok := m.items[req.ItemID]
	if !ok {
		return Line{}, errors.New("เมนูนี้ยังไม่พร้อมรับออเดอร์")
	}
	if !item.Available {
		return Line{}, errors.New(item.Name + " ปิดรับออเดอร์แล้ว กรุณาแก้รายการในตะกร้า")
	}
	if req.Quantity < 1 || req.Quantity > 99 || utf8.RuneCountInString(req.Note) > 240 {
		return Line{}, errors.New("กรุณาตรวจสอบจำนวนและหมายเหตุ")
	}
	if req.OptionIDs == nil {
		req.OptionIDs = []string{}
	}
	req.Note = strings.TrimSpace(req.Note)
	line := Line{LineInput: req, Name: item.Name, Category: item.Category, UnitPrice: item.Price, OptionNames: []string{}, Status: "pending"}
	selected := map[string]bool{}
	for _, id := range req.OptionIDs {
		o, ok := m.options[id]
		if ok && !o.Available {
			return Line{}, errors.New(item.Name + " · " + o.Name + " ยังไม่พร้อมขาย กรุณาเลือกใหม่")
		}
		if !ok || selected[id] {
			return Line{}, errors.New("ตัวเลือกไม่พร้อมขาย หรือเลือกซ้ำ")
		}
		selected[id] = true
		line.UnitPrice += *o.Price
		line.OptionNames = append(line.OptionNames, o.Name)
	}
	for _, group := range item.Groups {
		count := 0
		for _, id := range group.Options {
			if selected[id] {
				count++
				delete(selected, id)
			}
		}
		if count < group.Min || count > group.Max {
			return Line{}, errors.New("กรุณาตรวจสอบจำนวนตัวเลือก " + group.Name)
		}
		if count > group.Included {
			line.UnitPrice += (count - group.Included) * group.Extra
		}
	}
	if len(selected) > 0 {
		return Line{}, errors.New("ตัวเลือกไม่ตรงกับเมนู")
	}
	return line, nil
}
func validatePreference(lines []Line, preference string) bool {
	var savory, dessert bool
	for _, l := range lines {
		savory = savory || l.Category == "savory"
		dessert = dessert || l.Category == "dessert"
	}
	allowed := slices.Contains([]string{"savory_first", "dessert_first"}, preference)
	return allowed || (!(savory && dessert) && preference == "")
}
