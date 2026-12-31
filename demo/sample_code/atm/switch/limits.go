// Offline Limits: what a cash machine may pay out while the mainframe is down.
package atmswitch

import "sync"

const maxOffline = 50 // pounds per card and day

type Limits struct {
	mu   sync.Mutex
	paid map[string]int
}

func NewLimits() *Limits { return &Limits{paid: map[string]int{}} }

// Allow counts the withdrawal when it is allowed; the mainframe gets the list once it is back.
func (l *Limits) Allow(r Request) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.paid[r.Card]+r.Pounds > maxOffline {
		return false
	}
	l.paid[r.Card] += r.Pounds
	return true
}
