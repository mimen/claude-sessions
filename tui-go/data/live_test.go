package data

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestLoadLiveSessionsUsesClaudeMarkersWithoutCmux(t *testing.T) {
	home := t.TempDir()
	markers := filepath.Join(home, ".claude", "sessions")
	if err := os.MkdirAll(markers, 0o755); err != nil {
		t.Fatal(err)
	}
	marker := fmt.Sprintf(`{"pid":%d,"sessionId":"running","startedAt":0}`, os.Getpid())
	if err := os.WriteFile(filepath.Join(markers, "1.json"), []byte(marker), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", t.TempDir())
	live, err := loadLiveSessions(home)
	if err == nil {
		t.Fatal("missing cmux should still be reported")
	}
	if _, ok := live["running"]; !ok {
		t.Fatalf("session with a live Claude marker is not live: %+v", live)
	}
}
