package main

import (
	"github.com/honki12345/plasma-city/internal/pathutil"
)

func normalizePathForCompare(path string) string {
	return pathutil.NormalizePathForCompare(path)
}

func samePath(a, b string) bool {
	return pathutil.SamePath(a, b)
}
