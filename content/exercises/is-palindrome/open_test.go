package solution

import "testing"

func TestIsPalindromeExample(t *testing.T) {
	if !IsPalindrome("racecar") {
		t.Fatal("racecar must be palindrome")
	}
	if IsPalindrome("hello") {
		t.Fatal("hello must not be palindrome")
	}
}
