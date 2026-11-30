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
	"net/rpc"
	"net/rpc/jsonrpc"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// `cdd start --debug 5005` re-executes CDD under a headless Delve server, since
// a Go binary has no built-in debug agent like the JVM's JDWP. Delve's API is
// unauthenticated, so a bare port binds to loopback.

const (
	underDebuggerEnv = "CDD_UNDER_DEBUGGER"
	delveEnv         = "CDD_DLV"
	delveInstallHint = "go install github.com/go-delve/delve/cmd/dlv@latest"
)

// debuggerExec is a variable so tests can capture the command line.
var debuggerExec = runDelve

// splitDebugArgs takes the address out of `--debug ADDR` or `--debug=ADDR`,
// keeping --debug itself so it still sets the DEBUG log level.
func splitDebugArgs(args []string) (rest []string, addr string) {
	rest = make([]string, 0, len(args))
	for i := 0; i < len(args); i++ {
		arg := args[i]
		if arg == "--" {
			return append(rest, args[i:]...), addr
		}
		name, value, hasValue := strings.Cut(arg, "=")
		if name != "-debug" && name != "--debug" {
			rest = append(rest, arg)
			continue
		}
		if hasValue {
			if _, err := strconv.ParseBool(value); err == nil {
				rest = append(rest, arg)
				continue
			}
			rest = append(rest, name)
			addr = value
			continue
		}
		rest = append(rest, arg)
		// start takes no positional arguments, so a following non-option is the address.
		if i+1 < len(args) && !strings.HasPrefix(args[i+1], "-") {
			addr = args[i+1]
			i++
		}
	}
	return rest, addr
}

func normalizeDebugAddr(addr string) (listen, host string, port int, err error) {
	addr = strings.TrimSpace(addr)
	portText := addr
	host = loopback
	if strings.Contains(addr, ":") {
		host, portText, err = net.SplitHostPort(addr)
		if err != nil {
			return "", "", 0, fmt.Errorf("--debug %q is not a port or a host:port: %w", addr, err)
		}
	}
	port, err = strconv.Atoi(portText)
	if err != nil || port < 1 || port > 65535 {
		return "", "", 0, fmt.Errorf("--debug %q does not name a port between 1 and 65535", addr)
	}
	return net.JoinHostPort(host, strconv.Itoa(port)), host, port, nil
}

func isLoopback(host string) bool {
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// findDelve also checks where `go install` puts dlv, which is often not on PATH.
func findDelve() (string, error) {
	if env := strings.TrimSpace(os.Getenv(delveEnv)); env != "" {
		if _, err := os.Stat(env); err != nil {
			return "", fmt.Errorf("%s is set to %s, which cannot be used: %w", delveEnv, env, err)
		}
		return env, nil
	}
	if found, err := exec.LookPath("dlv"); err == nil {
		return found, nil
	}

	name := "dlv"
	if runtime.GOOS == "windows" {
		name = "dlv.exe"
	}
	var dirs []string
	if gobin := os.Getenv("GOBIN"); gobin != "" {
		dirs = append(dirs, gobin)
	}
	if gopath := os.Getenv("GOPATH"); gopath != "" {
		for _, p := range filepath.SplitList(gopath) {
			dirs = append(dirs, filepath.Join(p, "bin"))
		}
	}
	if userHome, err := os.UserHomeDir(); err == nil {
		dirs = append(dirs, filepath.Join(userHome, "go", "bin"))
	}
	for _, dir := range dirs {
		candidate := filepath.Join(dir, name)
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			return candidate, nil
		}
	}
	return "", errors.New("remote debugging needs Delve (dlv), which was not found on PATH, in GOBIN or GOPATH/bin.\n" +
		"Install it: " + delveInstallHint + "\n" +
		"or point " + delveEnv + " at an existing dlv")
}

func delveArgs(dlv, self, listen string, suspend bool, childArgs []string) []string {
	argv := []string{dlv, "exec", self,
		"--headless",
		"--listen=" + listen,
		"--api-version=2",
		"--accept-multiclient",
	}
	if !suspend {
		argv = append(argv, "--continue")
	}
	argv = append(argv, "--")
	return append(argv, childArgs...)
}

func runUnderDebugger(cdsHome, addr string, suspend bool) error {
	listen, host, port, err := normalizeDebugAddr(addr)
	if err != nil {
		return err
	}
	if listening(host, port) {
		return fmt.Errorf("something is already listening on %s, so the debugger cannot use it.\n"+
			"Stop it, or pass a different port to --debug", listen)
	}
	dlv, err := findDelve()
	if err != nil {
		return err
	}
	self, err := os.Executable()
	if err != nil {
		return fmt.Errorf("could not locate the cdd executable to debug: %w", err)
	}

	if !isLoopback(host) {
		warnf("The debugger listens on %s, which is reachable from other machines. Delve has no "+
			"authentication: anyone who can connect can run code as CDD. Prefer a bare port, which binds "+
			"to loopback, and reach it from elsewhere through an SSH tunnel.", listen)
	}

	stepf("Starting CDD under the debugger")
	infof("Debugger    %s (Delve, API v2)", listen)
	infof("Attach      VS Code: Go \"attach\" in \"remote\" mode; GoLand: Go Remote; or: dlv connect %s", listen)
	if suspend {
		infof("CDD is suspended until a client attaches and continues.")
	}
	fmt.Println()

	// CDD_HOME is passed on in case this process resolved it from the working directory.
	env := append(os.Environ(), underDebuggerEnv+"=1", "CDD_HOME="+cdsHome)
	return debuggerExec(delveArgs(dlv, self, listen, suspend, []string{"start", "--debug"}), env, listen)
}

// runDelve runs Delve and stops it once CDD exits. Delve hands the terminal to
// CDD, so Ctrl+C stops CDD alone, and with --accept-multiclient a headless Delve
// outlives its debuggee; without this, the terminal would hang after Ctrl+C.
func runDelve(argv, env []string, listen string) error {
	cmd := exec.Command(argv[0], argv[1:]...)
	cmd.Env = env
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr

	signal.Ignore(os.Interrupt)
	terminate := make(chan os.Signal, 1)
	signal.Notify(terminate, syscall.SIGTERM)

	if err := cmd.Start(); err != nil {
		return fmt.Errorf("could not start %s: %w", argv[0], err)
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()

	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	var client *rpc.Client
	exitStatus := -1
	for {
		select {
		case err := <-done:
			if client != nil {
				_ = client.Close()
			}
			if exitStatus >= 0 {
				os.Exit(exitStatus)
			}
			var exitErr *exec.ExitError
			if errors.As(err, &exitErr) {
				os.Exit(exitErr.ExitCode())
			}
			return err
		case <-terminate:
			stopDelve(cmd.Process)
		case <-ticker.C:
			if exitStatus >= 0 {
				continue
			}
			var exited bool
			client, exited, exitStatus = debuggeeState(client, listen)
			if exited {
				stopDelve(cmd.Process)
			}
		}
	}
}

var delveExitedRE = regexp.MustCompile(`has exited with status (-?\d+)`)

// debuggeeState asks Delve whether CDD has exited, reusing the client across calls.
func debuggeeState(client *rpc.Client, listen string) (*rpc.Client, bool, int) {
	if client == nil {
		conn, err := net.DialTimeout("tcp", listen, time.Second)
		if err != nil {
			return nil, false, -1
		}
		client = jsonrpc.NewClient(conn)
	}
	var reply struct {
		State struct {
			Exited     bool
			ExitStatus int
		}
	}
	err := client.Call("RPCServer.State", map[string]bool{"NonBlocking": true}, &reply)
	if err == nil {
		if reply.State.Exited {
			return client, true, reply.State.ExitStatus
		}
		return client, false, -1
	}
	if m := delveExitedRE.FindStringSubmatch(err.Error()); m != nil {
		status, _ := strconv.Atoi(m[1])
		return client, true, status
	}
	if errors.Is(err, rpc.ErrShutdown) {
		_ = client.Close()
		return nil, false, -1
	}
	return client, false, -1
}

// stopDelve sends SIGINT, on which Delve stops CDD and exits. Windows has no
// SIGINT to send to another process.
func stopDelve(p *os.Process) {
	if runtime.GOOS == "windows" {
		_ = p.Kill()
		return
	}
	_ = p.Signal(os.Interrupt)
}
