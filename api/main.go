package main

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"log"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/limiter"
	"github.com/jmoiron/sqlx"
)

func main() {
	s := server{password: os.Getenv("STAFF_PASSWORD"), tableCount: 12, secure: os.Getenv("COOKIE_SECURE") == "true"}
	if s.password == "" || os.Getenv("DATABASE_URL") == "" {
		log.Fatal("STAFF_PASSWORD and DATABASE_URL are required")
	}
	if value := os.Getenv("TABLE_COUNT"); value != "" {
		count, err := strconv.Atoi(value)
		if err != nil || count < 1 || count > 500 {
			log.Fatal("TABLE_COUNT must be 1 to 500")
		}
		s.tableCount = count
	}
	if err := validateCatalog(); err != nil {
		log.Fatal(err)
	}
	db, err := sqlx.Open("postgres", os.Getenv("DATABASE_URL"))
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()
	s.db = db
	db.SetMaxOpenConns(20)
	db.SetMaxIdleConns(5)
	db.SetConnMaxLifetime(30 * time.Minute)
	if err = s.init(); err != nil {
		log.Fatal(err)
	}
	addr := ":8080"
	if port := os.Getenv("PORT"); port != "" {
		addr = ":" + port
	}
	log.Fatal(s.app().Listen(addr))
}
func (s *server) app() *fiber.App {
	app := fiber.New(fiber.Config{DisableStartupMessage: true, BodyLimit: 256 * 1024, ErrorHandler: func(c *fiber.Ctx, err error) error {
		var e *fiber.Error
		if errors.As(err, &e) {
			return c.Status(e.Code).JSON(fiber.Map{"error": e.Message})
		}
		log.Printf("API %s %s: %v", c.Method(), c.Path(), err)
		return c.Status(500).JSON(fiber.Map{"error": "ระบบขัดข้อง กรุณาลองอีกครั้ง"})
	}})
	api := app.Group("/api", func(c *fiber.Ctx) error { c.Set("Cache-Control", "no-store"); return c.Next() })
	api.Get("/health", func(c *fiber.Ctx) error {
		if err := s.db.Ping(); err != nil {
			return err
		}
		return c.JSON(fiber.Map{"ok": true})
	})
	api.Get("/menu", func(c *fiber.Ctx) error {
		return s.snapshot(c, func(tx *sqlx.Tx) (any, error) { return loadMenu(tx, time.Now()) })
	})
	api.Get("/tables/:table", s.tableInfo)
	api.Get("/tables/:table/orders", s.history)
	api.Post("/tables/:table/orders", s.submit)
	staff := api.Group("/staff")
	staff.Post("/login", limiter.New(limiter.Config{Max: 15, Expiration: time.Minute, SkipSuccessfulRequests: true, LimitReached: func(c *fiber.Ctx) error {
		return fiber.NewError(429, "กรุณารอก่อนลองเข้าสู่ระบบอีกครั้ง")
	}}), s.login)
	staff.Use(s.auth)
	staff.Post("/logout", s.logout)
	staff.Get("/dashboard", s.dashboard)
	staff.Get("/live", s.liveRoute())
	staff.Get("/tables/:table", s.staffTable)
	staff.Post("/tables/:table/checkout", s.checkout)
	staff.Patch("/orders/:id", s.changeOrder)
	staff.Patch("/orders/:id/lines/:lineId", s.changeLine)
	staff.Patch("/stock", s.configure)
	staff.Patch("/prices", s.configure)
	staff.Patch("/hours", s.configure)
	return app
}
func readJSON(c *fiber.Ctx, v any) error {
	if !c.Is("json") || json.Unmarshal(c.Body(), v) != nil {
		return fiber.NewError(400, "รูปแบบข้อมูลไม่ถูกต้อง")
	}
	return nil
}
func (s *server) cookie(c *fiber.Ctx, name, value, path string, age int) {
	c.Cookie(&fiber.Cookie{Name: name, Value: value, Path: path, HTTPOnly: true, SameSite: "Strict", Secure: s.secure, MaxAge: age})
}
func (s *server) browser(c *fiber.Ctx) string {
	id := c.Cookies("jumbra_guest")
	if len(id) != 48 {
		id = token()
		s.cookie(c, "jumbra_guest", id, "/api", 60*60*24*365)
	}
	return digest([]byte(id))
}
func (s *server) login(c *fiber.Ctx) error {
	var req struct {
		Password string `json:"password"`
	}
	if err := readJSON(c, &req); err != nil {
		return err
	}
	if subtle.ConstantTimeCompare([]byte(digest([]byte(req.Password))), []byte(digest([]byte(s.password)))) != 1 {
		return fiber.NewError(401, "รหัสผ่านไม่ถูกต้อง")
	}
	id := token()
	if _, err := s.db.Exec("DELETE FROM staff_sessions WHERE expires_at<=now()"); err != nil {
		return err
	}
	if _, err := s.db.Exec("INSERT INTO staff_sessions(token_hash,expires_at) VALUES($1,now()+interval '12 hours')", digest([]byte(id))); err != nil {
		return err
	}
	s.cookie(c, "jumbra_staff", id, "/api/staff", 12*3600)
	return c.JSON(fiber.Map{"ok": true})
}
func (s *server) auth(c *fiber.Ctx) error {
	id := c.Cookies("jumbra_staff")
	if len(id) != 48 {
		return fiber.NewError(401, "กรุณาเข้าสู่ระบบ")
	}
	var valid bool
	if err := s.db.Get(&valid, "SELECT EXISTS(SELECT 1 FROM staff_sessions WHERE token_hash=$1 AND expires_at>now())", digest([]byte(id))); err != nil {
		return err
	}
	if !valid {
		return fiber.NewError(401, "กรุณาเข้าสู่ระบบอีกครั้ง")
	}
	return c.Next()
}
func (s *server) logout(c *fiber.Ctx) error {
	_, err := s.db.Exec("DELETE FROM staff_sessions WHERE token_hash=$1", digest([]byte(c.Cookies("jumbra_staff"))))
	if err != nil {
		return err
	}
	s.live.notify()
	s.cookie(c, "jumbra_staff", "", "/api/staff", -1)
	return c.JSON(fiber.Map{"ok": true})
}
func trimmed(s string, max int) bool {
	n := len([]rune(strings.TrimSpace(s)))
	return n > 0 && n <= max
}
