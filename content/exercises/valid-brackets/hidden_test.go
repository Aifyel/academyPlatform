package solution

import "testing"

func TestValidBracketsEdges(t *testing.T) {
	if !ValidBrackets("") {
		t.Fatal("empty must be valid")
	}
	if ValidBrackets("([)]") {
		t.Fatal("([)] must be invalid")
	}
	if !ValidBrackets("{[]}") {
		t.Fatal("{[]} must be valid")
	}
	if ValidBrackets("(") {
		t.Fatal("single opening must be invalid")
	}
	if ValidBrackets(")") {
		t.Fatal("single closing must be invalid")
	}
}
