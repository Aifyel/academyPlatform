package solution

import "testing"

func TestWalletDepositExample(t *testing.T) {
    var w Wallet
    if !w.Deposit(30) || w.Balance() != 30 {
        t.Fatalf("after deposit balance = %d, want 30", w.Balance())
    }
}
