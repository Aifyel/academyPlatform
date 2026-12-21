package solution

import "testing"

func TestIsAdultExamples(t *testing.T) {
 adult, err := IsAdult(18)
 if err != nil || !adult { t.Fatalf("IsAdult(18) = %t, %v; want true, nil", adult, err) }
 adult, err = IsAdult(12)
 if err != nil || adult { t.Fatalf("IsAdult(12) = %t, %v; want false, nil", adult, err) }
}
