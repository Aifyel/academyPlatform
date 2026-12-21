package solution

import "testing"

func TestWalletDepositEdges(t *testing.T) {
    var w *Wallet
    if w.Deposit(10) || w.Balance() != 0 {
        t.Error("nil wallet must reject deposit and report zero")
    }
    var v Wallet
    if v.Deposit(0) || v.Deposit(-5) || v.Balance() != 0 {
        t.Error("non-positive deposit changed balance")
    }
}
