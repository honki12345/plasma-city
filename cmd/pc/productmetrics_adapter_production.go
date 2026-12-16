//go:build !productmetrics_testhook

package main

import "github.com/honki12345/plasma-city/internal/productmetrics"

func configuredPrivateProductMetricsRunner() privateProductMetricsRunFunc {
	return runProductionProductMetricsChild
}

func configuredProductMetricsControlService() (*productmetrics.Service, error) {
	return openProductionProductMetricsService()
}
