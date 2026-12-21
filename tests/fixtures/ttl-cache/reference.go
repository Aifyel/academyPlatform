package main

import (
	"container/list"
	"errors"
	"sync"
	"time"
)

var ErrInvalid = errors.New("invalid cache configuration")

type ttlCacheEntry struct {
	key       string
	value     int64
	expiresAt time.Time
}

// TTLCache is a bounded in-memory cache with per-entry expiry and LRU eviction.
type TTLCache struct {
	mu       sync.Mutex
	capacity int
	ttl      time.Duration
	now      func() time.Time
	items    map[string]*list.Element
	order    *list.List // front is most recently used
}

func NewTTLCache(capacity int, ttl time.Duration, now func() time.Time) (*TTLCache, error) {
	if capacity < 1 || ttl <= 0 || now == nil {
		return nil, ErrInvalid
	}
	return &TTLCache{
		capacity: capacity,
		ttl:      ttl,
		now:      now,
		items:    make(map[string]*list.Element),
		order:    list.New(),
	}, nil
}

func validTTLKey(key string) bool {
	return len(key) >= 1 && len(key) <= 64
}

func (c *TTLCache) removeElement(el *list.Element) {
	entry := el.Value.(ttlCacheEntry)
	delete(c.items, entry.key)
	c.order.Remove(el)
}

func (c *TTLCache) purgeExpired(now time.Time) {
	for el := c.order.Front(); el != nil; {
		next := el.Next()
		if !now.Before(el.Value.(ttlCacheEntry).expiresAt) {
			c.removeElement(el)
		}
		el = next
	}
}

// Set inserts or updates key, restarting its TTL and marking it most recently used.
func (c *TTLCache) Set(key string, value int64) bool {
	if !validTTLKey(key) {
		return false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	now := c.now()
	if el, ok := c.items[key]; ok {
		entry := el.Value.(ttlCacheEntry)
		if now.Before(entry.expiresAt) {
			entry.value = value
			entry.expiresAt = now.Add(c.ttl)
			el.Value = entry
			c.order.MoveToFront(el)
			return true
		}
		c.removeElement(el)
	}
	if len(c.items) >= c.capacity {
		c.purgeExpired(now)
	}
	if len(c.items) >= c.capacity {
		if back := c.order.Back(); back != nil {
			c.removeElement(back)
		}
	}
	el := c.order.PushFront(ttlCacheEntry{key: key, value: value, expiresAt: now.Add(c.ttl)})
	c.items[key] = el
	return true
}

// Get returns the value for a live key without extending its TTL.
func (c *TTLCache) Get(key string) (int64, bool) {
	if !validTTLKey(key) {
		return 0, false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	el, ok := c.items[key]
	if !ok {
		return 0, false
	}
	entry := el.Value.(ttlCacheEntry)
	if !c.now().Before(entry.expiresAt) {
		c.removeElement(el)
		return 0, false
	}
	c.order.MoveToFront(el)
	return entry.value, true
}

// Len counts only live (not expired) entries.
func (c *TTLCache) Len() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.purgeExpired(c.now())
	return len(c.items)
}
