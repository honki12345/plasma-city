package beads

import "testing"

// The API hands handlers class-wrapped, cached stores; the comment capability
// must be found through both layers or every comment call answers 501.
func TestCommenterForSeesThroughClassAndCacheWrappers(t *testing.T) {
	mem := NewMemStore()
	b, err := mem.Create(Bead{Title: "x"})
	if err != nil {
		t.Fatal(err)
	}
	wrapped := WorkStore{Store: NewCachingStoreForTest(mem, nil)}
	c, ok := CommenterFor(wrapped)
	if !ok {
		t.Fatal("CommenterFor(WorkStore{CachingStore{MemStore}}) found no commenter")
	}
	if _, err := c.AddComment(b.ID, "hoon", "메모"); err != nil {
		t.Fatal(err)
	}
	got, err := c.Comments(b.ID)
	if err != nil || len(got) != 1 || got[0].Text != "메모" || got[0].Author != "hoon" {
		t.Fatalf("comments = %+v err=%v", got, err)
	}
	if _, ok := CommenterFor(nil); ok {
		t.Fatal("nil store reported a commenter")
	}
}
