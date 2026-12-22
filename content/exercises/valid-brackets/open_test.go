package solution

import "testing"

func TestValidBracketsExample(t *testing.T) {
	if !ValidBrackets("()[]{}") {
		t.Fatal("()[]{} must be valid")
	}
	if ValidBrackets("(]") {
		t.Fatal("(] must be invalid")
	}
}
