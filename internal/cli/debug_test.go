/*
 * Copyright (c) 2026, Choreo Labs LLC. (https://choreolabs.com).
 *
 * Choreo Labs licenses this file to you under the Apache License,
 * Version 2.0 (the "License"); you may not use this file except
 * in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

package cli

import (
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"
)

func TestSplitDebugArgs(t *testing.T) {
	cases := []struct {
		name     string
		args     []string
		wantRest []string
		wantAddr string
	}{
		{"no flags", nil, []string{}, ""},
		{"log level only", []string{"--debug"}, []string{"--debug"}, ""},
		{"single dash", []string{"-debug", "5005"}, []string{"-debug"}, "5005"},
		{"port", []string{"--debug", "5005"}, []string{"--debug"}, "5005"},
		{"host and port", []string{"--debug", "0.0.0.0:5005"}, []string{"--debug"}, "0.0.0.0:5005"},
		{"equals form", []string{"--debug=5005"}, []string{"--debug"}, "5005"},
		{"boolean equals form", []string{"--debug=true"}, []string{"--debug=true"}, ""},
		{"followed by an option", []string{"--debug", "--debug-suspend"}, []string{"--debug", "--debug-suspend"}, ""},
		{"with suspend", []string{"--debug", "5005", "--debug-suspend"}, []string{"--debug", "--debug-suspend"}, "5005"},
		{"after the terminator", []string{"--", "--debug", "5005"}, []string{"--", "--debug", "5005"}, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			rest, addr := splitDebugArgs(c.args)
			if !reflect.DeepEqual(rest, c.wantRest) || addr != c.wantAddr {
				t.Errorf("splitDebugArgs(%q) = %q, %q; want %q, %q", c.args, rest, addr, c.wantRest, c.wantAddr)
			}
		})
	}
}

func TestNormalizeDebugAddr(t *testing.T) {
	cases := []struct {
		in, listen, host string
		wantErr          bool
	}{
		{in: "5005", listen: "127.0.0.1:5005", host: "127.0.0.1"},
		{in: "localhost:2345", listen: "localhost:2345", host: "localhost"},
		{in: "0.0.0.0:5005", listen: "0.0.0.0:5005", host: "0.0.0.0"},
		{in: ":5005", listen: ":5005", host: ""},
		{in: "[::1]:5005", listen: "[::1]:5005", host: "::1"},
		{in: "0", wantErr: true},
		{in: "70000", wantErr: true},
		{in: "abc", wantErr: true},
		{in: "host:", wantErr: true},
	}
	for _, c := range cases {
		t.Run(c.in, func(t *testing.T) {
			listen, host, _, err := normalizeDebugAddr(c.in)
			if c.wantErr {
				if err == nil {
					t.Errorf("normalizeDebugAddr(%q) accepted an invalid address as %q", c.in, listen)
				}
				return
			}
			if err != nil || listen != c.listen || host != c.host {
				t.Errorf("normalizeDebugAddr(%q) = %q, %q, %v; want %q, %q", c.in, listen, host, err, c.listen, c.host)
			}
		})
	}
}

func TestIsLoopback(t *testing.T) {
	for host, want := range map[string]bool{
		"127.0.0.1": true, "localhost": true, "::1": true,
		"0.0.0.0": false, "": false, "10.0.0.5": false, "example.com": false,
	} {
		if got := isLoopback(host); got != want {
			t.Errorf("isLoopback(%q) = %v, want %v", host, got, want)
		}
	}
}

func TestDelveArgs(t *testing.T) {
	child := []string{"start", "--debug"}
	running := delveArgs("/x/dlv", "/pack/bin/cdd", "127.0.0.1:5005", false, child)
	want := []string{"/x/dlv", "exec", "/pack/bin/cdd", "--headless", "--listen=127.0.0.1:5005",
		"--api-version=2", "--accept-multiclient", "--continue", "--", "start", "--debug"}
	if !reflect.DeepEqual(running, want) {
		t.Errorf("delveArgs = %q, want %q", running, want)
	}

	suspended := delveArgs("/x/dlv", "/pack/bin/cdd", "127.0.0.1:5005", true, child)
	if slices.Contains(suspended, "--continue") {
		t.Errorf("a suspended start continues anyway: %q", suspended)
	}
}

func TestFindDelveHonoursEnvironment(t *testing.T) {
	dlv := filepath.Join(t.TempDir(), "dlv")
	if err := os.WriteFile(dlv, nil, 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv(delveEnv, dlv)
	if got, err := findDelve(); err != nil || got != dlv {
		t.Errorf("findDelve() = %q, %v; want %q", got, err, dlv)
	}

	t.Setenv(delveEnv, filepath.Join(t.TempDir(), "missing"))
	if _, err := findDelve(); err == nil {
		t.Error("findDelve() accepted a CDD_DLV that does not exist")
	}
}

func TestFindDelveExplainsTheInstall(t *testing.T) {
	t.Setenv(delveEnv, "")
	t.Setenv("PATH", t.TempDir())
	t.Setenv("GOBIN", "")
	t.Setenv("GOPATH", t.TempDir())
	t.Setenv("HOME", t.TempDir())
	t.Setenv("USERPROFILE", t.TempDir())
	_, err := findDelve()
	if err == nil || !strings.Contains(err.Error(), delveInstallHint) {
		t.Errorf("findDelve() error = %v, want the install hint", err)
	}
}

func freePort(t *testing.T) int {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("could not take a port: %v", err)
	}
	port := l.Addr().(*net.TCPAddr).Port
	_ = l.Close()
	return port
}

// debugPack sets up a pack with a stand-in dlv and records what start hands to Delve.
func debugPack(t *testing.T) (home string, calls *[][]string, envs *[][]string) {
	t.Helper()
	home = t.TempDir()
	conf := filepath.Join(home, filepath.FromSlash(confDir))
	if err := os.MkdirAll(conf, 0o755); err != nil {
		t.Fatal(err)
	}
	yaml := fmt.Sprintf("addr:\n  host: 127.0.0.1\n  port: %d\n", freePort(t))
	if err := os.WriteFile(filepath.Join(home, filepath.FromSlash(configFile)), []byte(yaml), 0o644); err != nil {
		t.Fatal(err)
	}
	dlv := filepath.Join(t.TempDir(), "dlv")
	if err := os.WriteFile(dlv, nil, 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CDD_HOME", home)
	t.Setenv(delveEnv, dlv)
	t.Setenv(underDebuggerEnv, "")

	calls, envs = &[][]string{}, &[][]string{}
	previousExec, previousRun := debuggerExec, runtimeRun
	debuggerExec = func(argv, env []string, _ string) error {
		*calls = append(*calls, argv)
		*envs = append(*envs, env)
		return nil
	}
	runtimeRun = func(string) { t.Error("the runtime started in the process meant to hand over to Delve") }
	t.Cleanup(func() { debuggerExec, runtimeRun = previousExec, previousRun })
	return home, calls, envs
}

func TestStartWithDebugPortHandsOverToDelve(t *testing.T) {
	home, calls, envs := debugPack(t)
	port := strconv.Itoa(freePort(t))

	if err := runStart([]string{"--debug", port}); err != nil {
		t.Fatalf("runStart: %v", err)
	}
	if len(*calls) != 1 {
		t.Fatalf("Delve was started %d times, want once", len(*calls))
	}
	argv := (*calls)[0]
	if !slices.Contains(argv, "--listen=127.0.0.1:"+port) || !slices.Contains(argv, "--continue") {
		t.Errorf("Delve command line = %q", argv)
	}
	if tail := argv[len(argv)-3:]; !reflect.DeepEqual(tail, []string{"--", "start", "--debug"}) {
		t.Errorf("the debuggee is started with %q, want start --debug", tail)
	}
	env := (*envs)[0]
	if !slices.Contains(env, underDebuggerEnv+"=1") || !slices.Contains(env, "CDD_HOME="+home) {
		t.Errorf("the debuggee environment lacks the debugger marker or the home: %q", env)
	}
}

func TestStartWithDebugSuspendDoesNotContinue(t *testing.T) {
	_, calls, _ := debugPack(t)
	if err := runStart([]string{"--debug", strconv.Itoa(freePort(t)), "--debug-suspend"}); err != nil {
		t.Fatalf("runStart: %v", err)
	}
	if len(*calls) != 1 || slices.Contains((*calls)[0], "--continue") {
		t.Errorf("Delve command line = %q, want one without --continue", *calls)
	}
}

func TestStartRefusesADebugPortInUse(t *testing.T) {
	_, calls, _ := debugPack(t)
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = l.Close() }()

	err = runStart([]string{"--debug", strconv.Itoa(l.Addr().(*net.TCPAddr).Port)})
	if err == nil || !strings.Contains(err.Error(), "already listening") {
		t.Errorf("runStart error = %v, want the port refused", err)
	}
	if len(*calls) != 0 {
		t.Error("Delve was started on a port something else holds")
	}
}

func TestStartRejectsSuspendWithoutAPort(t *testing.T) {
	debugPack(t)
	if err := runStart([]string{"--debug-suspend"}); !errors.Is(err, errUsage) {
		t.Errorf("runStart error = %v, want a usage error", err)
	}
}

func TestStartUnderDebuggerRunsTheRuntime(t *testing.T) {
	_, calls, _ := debugPack(t)
	t.Setenv(underDebuggerEnv, "1")
	t.Setenv("LOG_LEVEL", "")
	ran := false
	runtimeRun = func(string) { ran = true }

	if err := runStart([]string{"--debug", "5005"}); err != nil {
		t.Fatalf("runStart: %v", err)
	}
	if len(*calls) != 0 || !ran {
		t.Errorf("under the debugger: Delve started %d times, runtime ran = %v", len(*calls), ran)
	}
	if got := os.Getenv("LOG_LEVEL"); got != "DEBUG" {
		t.Errorf("LOG_LEVEL = %q under the debugger, want DEBUG", got)
	}
}
