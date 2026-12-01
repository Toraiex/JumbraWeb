package main

import (
	"testing"
	"time"
)

func TestBangkokNight(t *testing.T) {
	for _, test := range []struct {
		utc           string
		savory, other bool
		day           string
	}{
		{"2026-11-25T10:59:59Z", false, false, "2026-11-25"},
		{"2026-11-25T11:00:00Z", true, true, "2026-11-25"},
		{"2026-11-25T15:59:59Z", true, true, "2026-11-25"},
		{"2026-11-25T16:00:00Z", false, true, "2026-11-25"},
		{"2026-11-25T17:45:00Z", false, true, "2026-11-25"},
		{"2026-11-25T18:00:00Z", false, false, "2026-11-25"},
	} {
		now, _ := time.Parse(time.RFC3339, test.utc)
		modes := map[string]string{}
		if businessDay(now) != test.day || categoryOpen("savory", now, modes) != test.savory || categoryOpen("drink", now, modes) != test.other || categoryOpen("dessert", now, modes) != test.other {
			t.Errorf("boundary %s", test.utc)
		}
		if !categoryOpen("savory", now, map[string]string{"savory": "open"}) || categoryOpen("drink", now, map[string]string{"drink": "closed"}) {
			t.Fatal("override ignored")
		}
	}
}

func TestPriceAndValidateChoices(t *testing.T) {
	zero, ten := 0, 10
	menu := Catalog{Items: []Item{{ID: "toast", Name: "Toast", Category: "dessert", Price: 35, Groups: []Group{{Name: "toppings", Options: []string{"a", "b", "c"}, Min: 1, Max: 2, Included: 1, Extra: 5}}, Requires: []string{"bread"}}}, Options: []Option{{ID: "a", Price: &zero}, {ID: "b", Price: &ten}, {ID: "c", Price: nil}, {ID: "bread", Price: &zero}}}
	menu.prepare(time.Date(2026, 11, 25, 13, 0, 0, 0, time.UTC), map[string]bool{}, map[string]int{}, map[string]string{})
	req := LineInput{ItemID: "toast", Quantity: 2, OptionIDs: []string{"a", "b"}}
	line, err := menu.quote(req)
	if err != nil || line.UnitPrice != 50 || line.Quantity != 2 {
		t.Fatalf("want 2 at 50, got %+v %v", line, err)
	}
	for _, ids := range [][]string{nil, {"a", "a"}, {"b", "c"}, {"a", "b", "c"}, {"bread"}, {"x"}} {
		req.OptionIDs = ids
		if _, err := menu.quote(req); err == nil {
			t.Errorf("accepted invalid choices %v", ids)
		}
	}
	req.OptionIDs = []string{"a"}
	req.Quantity = 0
	if _, err := menu.quote(req); err == nil {
		t.Error("accepted zero quantity")
	}
	req.Quantity = 1
	menu.prepare(time.Date(2026, 11, 25, 13, 0, 0, 0, time.UTC), map[string]bool{"option:bread": false}, nil, nil)
	if _, err := menu.quote(req); err == nil {
		t.Error("required ingredient sold out")
	}
}
