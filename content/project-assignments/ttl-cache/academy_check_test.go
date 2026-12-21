package main

import (
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"
)

type academyClock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *academyClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *academyClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = c.t.Add(d)
}

func academyCache(t *testing.T, capacity int, ttl time.Duration, clock *academyClock) *TTLCache {
	t.Helper()
	cache, err := NewTTLCache(capacity, ttl, clock.Now)
	if err != nil || cache == nil {
		t.Fatalf("NewTTLCache(%d, %v): %v, %v", capacity, ttl, cache, err)
	}
	return cache
}

func academyCacheGet(t *testing.T, cache *TTLCache, key string, want int64) {
	t.Helper()
	got, ok := cache.Get(key)
	if !ok || got != want {
		t.Fatalf("Get(%q) = %d, %t; want %d, true", key, got, ok, want)
	}
}

func academyCacheMiss(t *testing.T, cache *TTLCache, key string) {
	t.Helper()
	if got, ok := cache.Get(key); ok || got != 0 {
		t.Fatalf("Get(%q) = %d, %t; want 0, false", key, got, ok)
	}
}

func TestAcademyCacheBasics(t *testing.T) {
	clock := &academyClock{t: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)}
	for _, tc := range []struct {
		capacity int
		ttl      time.Duration
		now      func() time.Time
	}{
		{0, time.Second, clock.Now},
		{-1, time.Second, clock.Now},
		{1, 0, clock.Now},
		{1, -time.Second, clock.Now},
		{1, time.Second, nil},
	} {
		if cache, err := NewTTLCache(tc.capacity, tc.ttl, tc.now); cache != nil || !errors.Is(err, ErrInvalid) {
			t.Fatalf("NewTTLCache(%d, %v) = %v, %v; want nil, ErrInvalid", tc.capacity, tc.ttl, cache, err)
		}
	}
	cache := academyCache(t, 3, time.Minute, clock)
	if cache.Len() != 0 {
		t.Fatalf("empty Len = %d, want 0", cache.Len())
	}
	if !cache.Set("alpha", 10) || !cache.Set("beta", -5) {
		t.Fatal("valid Set was rejected")
	}
	academyCacheGet(t, cache, "alpha", 10)
	academyCacheGet(t, cache, "beta", -5)
	academyCacheMiss(t, cache, "missing")
	if !cache.Set("alpha", 11) {
		t.Fatal("overwrite rejected")
	}
	academyCacheGet(t, cache, "alpha", 11)
	if cache.Len() != 2 {
		t.Fatalf("Len after overwrite = %d, want 2", cache.Len())
	}
	for _, key := range []string{"", strings.Repeat("k", 65)} {
		if cache.Set(key, 1) {
			t.Errorf("Set(%q) accepted invalid key", key)
		}
		academyCacheMiss(t, cache, key)
	}
	if cache.Len() != 2 {
		t.Fatalf("invalid keys changed Len to %d, want 2", cache.Len())
	}
}

func TestAcademyCacheExpiryBoundary(t *testing.T) {
	clock := &academyClock{t: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)}
	cache := academyCache(t, 4, 10*time.Second, clock)
	cache.Set("key", 7)
	clock.Advance(9 * time.Second)
	academyCacheGet(t, cache, "key", 7) // touch must not extend TTL
	clock.Advance(1 * time.Second)      // exactly at expiry
	academyCacheMiss(t, cache, "key")
	if cache.Len() != 0 {
		t.Fatalf("Len at expiry = %d, want 0", cache.Len())
	}
	if !cache.Set("key", 8) {
		t.Fatal("re-Set after expiry rejected")
	}
	clock.Advance(9 * time.Second)
	academyCacheGet(t, cache, "key", 8)
}

func TestAcademyCacheLRUEviction(t *testing.T) {
	clock := &academyClock{t: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)}
	cache := academyCache(t, 2, time.Hour, clock)
	cache.Set("a", 1)
	cache.Set("b", 2)
	academyCacheGet(t, cache, "a", 1) // b is now least recently used
	cache.Set("c", 3)
	academyCacheMiss(t, cache, "b")
	academyCacheGet(t, cache, "a", 1)
	academyCacheGet(t, cache, "c", 3)

	cache2 := academyCache(t, 2, time.Hour, clock)
	cache2.Set("a", 1)
	cache2.Set("b", 2)
	cache2.Set("a", 10) // overwrite refreshes recency
	cache2.Set("c", 3)
	academyCacheMiss(t, cache2, "b")
	academyCacheGet(t, cache2, "a", 10)
}

func TestAcademyCacheExpiredBeforeEviction(t *testing.T) {
	clock := &academyClock{t: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)}
	cache := academyCache(t, 2, 10*time.Second, clock)
	cache.Set("old", 1)
	clock.Advance(5 * time.Second)
	cache.Set("fresh", 2)
	clock.Advance(6 * time.Second) // old expired at +10s, fresh lives until +15s
	if !cache.Set("new", 3) {
		t.Fatal("Set after expiry rejected")
	}
	academyCacheMiss(t, cache, "old")
	academyCacheGet(t, cache, "fresh", 2)
	academyCacheGet(t, cache, "new", 3)
	if cache.Len() != 2 {
		t.Fatalf("Len = %d, want 2", cache.Len())
	}
}

func TestAcademyCacheLenCountsLiveOnly(t *testing.T) {
	clock := &academyClock{t: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)}
	cache := academyCache(t, 10, 5*time.Second, clock)
	cache.Set("a", 1)
	cache.Set("b", 2)
	clock.Advance(time.Hour)
	if got := cache.Len(); got != 0 {
		t.Fatalf("Len with only expired entries = %d, want 0", got)
	}
}

func TestAcademyCacheConcurrentAccess(t *testing.T) {
	clock := &academyClock{t: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)}
	cache := academyCache(t, 100, time.Hour, clock)
	const n = 50
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			key := fmt.Sprintf("key-%02d", i)
			if !cache.Set(key, int64(i)) {
				t.Errorf("concurrent Set(%q) rejected", key)
			}
			if got, ok := cache.Get(key); !ok || got != int64(i) {
				t.Errorf("concurrent Get(%q) = %d, %t", key, got, ok)
			}
		}(i)
	}
	wg.Wait()
	if cache.Len() != n {
		t.Fatalf("concurrent Len = %d, want %d", cache.Len(), n)
	}
}
