package main

import "testing"

func TestRename(t *testing.T) {
	if Rename(nil, "name") == nil {
		t.Fatal("nil profile accepted")
	}
	p := Profile{Name: "original"}
	if Rename(&p, "  ") == nil || p.Name != "original" {
		t.Fatal("invalid name changed profile", p)
	}
	if err := Rename(&p, "  Alice  "); err != nil || p.Name != "Alice" {
		t.Fatal(p, err)
	}
}
func TestStructCopyAndSliceAlias(t *testing.T) {
	original := Profile{Name: "Ada", Tags: []string{"go"}}
	copyOfProfile := original
	copyOfProfile.Name = "Grace"
	copyOfProfile.Tags[0] = "backend"
	if original.Name != "Ada" || original.Tags[0] != "backend" {
		t.Fatal(original)
	}
	copyOfProfile.Tags = append([]string(nil), original.Tags...)
	copyOfProfile.Tags[0] = "testing"
	if original.Tags[0] != "backend" {
		t.Fatal(original)
	}
}
