//go:build ignore

package main

import (
	"os"

	"github.com/honki12345/plasma-city/internal/testpolicy/timingplancli"
)

func main() {
	os.Exit(timingplancli.Run(os.Args[1:], os.Stdout, os.Stderr))
}
