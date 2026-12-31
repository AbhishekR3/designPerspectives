// Withdrawal Router: takes the requests of all cash machines and asks the mainframe.
package atmswitch

import (
	"context"
	"time"
)

const answerWithin = 4 * time.Second

type Request struct {
	Machine string
	Card    string
	Pounds  int
}

type Mainframe interface {
	Approve(ctx context.Context, r Request) (bool, error)
}

// Route falls back to the offline limits when the mainframe does not answer in time.
func Route(ctx context.Context, bank Mainframe, limits *Limits, r Request) bool {
	ctx, cancel := context.WithTimeout(ctx, answerWithin)
	defer cancel()
	ok, err := bank.Approve(ctx, r)
	if err != nil {
		return limits.Allow(r)
	}
	return ok
}
