package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/gofiber/contrib/websocket"
	"github.com/gofiber/fiber/v2"
)

// Each screen needs the newest committed state. One queued wakeup also covers
// commits made while an earlier snapshot is being read or sent.
type kitchenEvents struct {
	mu      sync.Mutex
	screens map[chan struct{}]bool
}

func (e *kitchenEvents) subscribe() (chan struct{}, func()) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.screens == nil {
		e.screens = make(map[chan struct{}]bool)
	}
	ch := make(chan struct{}, 1)
	e.screens[ch] = true
	return ch, func() { e.mu.Lock(); delete(e.screens, ch); e.mu.Unlock() }
}

func (e *kitchenEvents) notify() {
	e.mu.Lock()
	defer e.mu.Unlock()
	for ch := range e.screens {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}

func (s *server) liveRoute() fiber.Handler {
	upgrade := websocket.New(s.kitchenStream, websocket.Config{EnableCompression: true})
	return func(c *fiber.Ctx) error {
		origin, err := url.Parse(c.Get("Origin"))
		if err != nil || (origin.Scheme != "http" && origin.Scheme != "https") || origin.Host == "" ||
			(!strings.EqualFold(origin.Host, c.Get("Host")) && !strings.EqualFold(origin.Host, c.Get("X-Forwarded-Host"))) {
			return fiber.ErrForbidden
		}
		if !websocket.IsWebSocketUpgrade(c) {
			return fiber.ErrUpgradeRequired
		}
		c.Locals("sessionHash", digest([]byte(c.Cookies("jumbra_staff"))))
		return upgrade(c)
	}
}

// Hours and the reporting date can change even if nobody edits an order.
func nextKitchenBoundary(now time.Time) time.Time {
	local := now.In(bangkok)
	for _, hour := range []int{1, 6, 18, 23, 25} {
		at := time.Date(local.Year(), local.Month(), local.Day(), hour, 0, 0, 0, bangkok)
		if at.After(now) {
			return at
		}
	}
	panic("missing next business boundary")
}

func (s *server) kitchenStream(c *websocket.Conn) {
	changes, unsubscribe := s.live.subscribe()
	defer unsubscribe()
	done := make(chan struct{})
	c.SetReadLimit(512)
	c.SetReadDeadline(time.Now().Add(75 * time.Second))
	c.SetPongHandler(func(string) error { return c.SetReadDeadline(time.Now().Add(75 * time.Second)) })
	go func() {
		defer close(done)
		for {
			if _, _, err := c.ReadMessage(); err != nil {
				return
			}
		}
	}()
	defer func() { c.Close(); <-done }()
	heartbeat := time.NewTicker(30 * time.Second)
	defer heartbeat.Stop()
	hash := c.Locals("sessionHash").(string)
	var lastMenu string
	for {
		expires, menu, dashboard, err := s.kitchenSnapshot(hash)
		if err == sql.ErrNoRows {
			c.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(4401, "session expired"), time.Now().Add(time.Second))
			return
		}
		if err != nil {
			return
		}
		message := fiber.Map{"dashboard": dashboard}
		if string(menu) != lastMenu {
			message["menu"] = menu
			lastMenu = string(menu)
		}
		c.SetWriteDeadline(time.Now().Add(10 * time.Second))
		if err := c.WriteJSON(message); err != nil {
			return
		}
		next := nextKitchenBoundary(time.Now())
		if expires.Before(next) {
			next = expires
		}
		timer := time.NewTimer(time.Until(next))
	wait:
		for {
			select {
			case <-done:
				timer.Stop()
				return
			case <-changes:
				timer.Stop()
				break wait
			case <-timer.C:
				break wait
			case <-heartbeat.C:
				if err := c.WriteControl(websocket.PingMessage, nil, time.Now().Add(5*time.Second)); err != nil {
					timer.Stop()
					return
				}
			}
		}
	}
}

func (s *server) kitchenSnapshot(hash string) (time.Time, json.RawMessage, any, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	tx, err := s.db.BeginTxx(ctx, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
	var expires time.Time
	if err != nil {
		return expires, nil, nil, err
	}
	defer tx.Rollback()
	if err = tx.Get(&expires, "SELECT expires_at FROM staff_sessions WHERE token_hash=$1 AND expires_at>now()", hash); err != nil {
		return expires, nil, nil, err
	}
	menu, err := loadMenu(tx, time.Now())
	if err != nil {
		return expires, nil, nil, err
	}
	data, err := s.dashboardData(tx, menu)
	if err != nil {
		return expires, nil, nil, err
	}
	encoded, err := json.Marshal(menu)
	if err != nil {
		return expires, nil, nil, err
	}
	return expires, encoded, data, tx.Commit()
}
