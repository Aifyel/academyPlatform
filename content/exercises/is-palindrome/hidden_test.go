package solution

import "testing"

func TestIsPalindromeEdges(t *testing.T) {
	if !IsPalindrome("A man, a plan, a canal: Panama") {
		t.Fatal("Panama phrase must be palindrome")
	}
	if IsPalindrome("race a car") {
		t.Fatal("race a car must not be palindrome")
	}
	if !IsPalindrome("") {
		t.Fatal("empty string must be palindrome")
	}
	if !IsPalindrome("12321") {
		t.Fatal("12321 must be palindrome")
	}
	if !IsPalindrome("No 'x' in Nixon") {
		t.Fatal("Nixon phrase must be palindrome")
	}
}
