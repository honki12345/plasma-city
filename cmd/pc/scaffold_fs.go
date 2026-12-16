package main

import (
	"github.com/honki12345/plasma-city/internal/cityinit"
	"github.com/honki12345/plasma-city/internal/fsys"
)

var _ cityinit.ScaffoldFS = fsys.OSScaffoldFS{}
