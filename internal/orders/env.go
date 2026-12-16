package orders

import "fmt"

// ValidateExecEnvOverrides rejects [order.env] keys owned by the controller.
func ValidateExecEnvOverrides(a Order) error {
	for key := range a.Env {
		if IsReservedExecEnvKey(key) {
			return fmt.Errorf("order %q: [order.env] cannot override controller-owned env key %q", a.ScopedName(), key)
		}
	}
	return nil
}

// IsReservedExecEnvKey reports whether key is controlled by order execution.
func IsReservedExecEnvKey(key string) bool {
	switch key {
	case
		"BD_BACKUP_ENABLED",
		"BD_EXPORT_AUTO",
		"BEADS_ACTOR",
		"BEADS_BACKUP_ENABLED",
		"BEADS_CREDENTIALS_FILE",
		"BEADS_DIR",
		"BEADS_DOLT_AUTO_START",
		"BEADS_DOLT_PASSWORD",
		"BEADS_DOLT_SERVER_HOST",
		"BEADS_DOLT_SERVER_PORT",
		"BEADS_DOLT_SERVER_SOCKET",
		"BEADS_DOLT_SERVER_TLS",
		"BEADS_DOLT_SERVER_USER",
		"BEADS_DOLT_SYNC_CLI_REMOTES",
		"BEADS_ROUTING_MODE",
		"BD_DOLT_SYNC_CLI_REMOTES",
		"BD_ROUTING_MODE",
		"PC_BEADS",
		"PC_BEADS_PREFIX",
		"PC_BEADS_SCOPE_ROOT",
		"PC_CITY",
		"PC_CITY_PATH",
		"PC_CITY_ROOT",
		"PC_CITY_RUNTIME_DIR",
		"PC_CONTROL_DISPATCHER_TRACE_DEFAULT",
		"PC_DOLT",
		"PC_DOLT_CONFIG_FILE",
		"PC_DOLT_DATA_DIR",
		"PC_DOLT_HOST",
		"PC_DOLT_LOCK_FILE",
		"PC_DOLT_LOG_FILE",
		"PC_DOLT_MANAGED_LOCAL",
		"PC_DOLT_PASSWORD",
		"PC_DOLT_PID_FILE",
		"PC_DOLT_PORT",
		"PC_DOLT_STATE_FILE",
		"PC_DOLT_USER",
		ExecOutcomeFileEnv,
		"PC_PACK_DIR",
		"PC_PACK_NAME",
		"PC_PACK_STATE_DIR",
		"PC_RIG",
		"PC_RIG_ROOT",
		"PC_STORE_ROOT",
		"PC_STORE_SCOPE",
		"ORDER_DIR",
		"PACK_DIR":
		return true
	default:
		return false
	}
}
