#!/bin/bash
# Stop what go_live.sh started: the tunnel first, then the server. The store and secrets stay.
. "$(dirname "$0")/live_common.sh"
one_at_a_time
if pid=$(tunnel_pid); then stop tunnel "$pid"; say "Stopped the tunnel."; else say "No tunnel was running."; fi
if pid=$(server_pid); then stop server "$pid"; say "Stopped the server."; else say "No server was running."; fi
if pid=$(awake_pid); then stop awake "$pid"; say "This Mac may sleep again."; fi
