package gateway

import (
	"testing"
	"time"
)

func TestHashTicketTokenGolden(t *testing.T) {
	// 跨语言对拍:第一个为 RFC 4231 标准向量,后两个与 packages/shared ticket.ts 对齐。
	cases := []struct{ secret, token, want string }{
		{"key", "The quick brown fox jumps over the lazy dog", "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8"},
		{"test-secret", "test-token", "4bd72343ca044f8aab1d98f07606cdb1cf47df0c089ff7b5b2df44e40d869970"},
		{"abc", "xyz", "c03d0898b76731130f3e2134b39b824c53c4e62a55b3c020a4be6d5ada606102"},
	}
	for _, c := range cases {
		if got := hashTicketToken(c.secret, c.token); got != c.want {
			t.Errorf("hashTicketToken(%q, %q) = %s, want %s", c.secret, c.token, got, c.want)
		}
	}
}

func TestValidateTicket(t *testing.T) {
	now := time.Now()
	future := now.Add(time.Minute)
	past := now.Add(-time.Minute)

	base := func() *Ticket {
		return &Ticket{ID: 1, Status: "ACTIVE", ExpiresAt: future, MaxRequests: 16}
	}

	if err := validateTicket(base(), now); err != nil {
		t.Errorf("valid ticket: err = %v", err)
	}

	tt := base()
	tt.Status = "REVOKED"
	if err := validateTicket(tt, now); err != errTicketInactive {
		t.Errorf("REVOKED: err = %v, want errTicketInactive", err)
	}

	tt = base()
	tt.ExpiresAt = past
	if err := validateTicket(tt, now); err != errTicketExpired {
		t.Errorf("expired: err = %v, want errTicketExpired", err)
	}

	tt = base()
	consumed := now
	tt.ConsumedAt = &consumed
	if err := validateTicket(tt, now); err != errTicketConsumed {
		t.Errorf("consumed: err = %v, want errTicketConsumed", err)
	}

	tt = base()
	tt.MaxRequests = 0
	if err := validateTicket(tt, now); err != errTicketExhausted {
		t.Errorf("exhausted: err = %v, want errTicketExhausted", err)
	}
}
