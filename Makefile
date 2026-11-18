# LAN-Sync Makefile
# Otomasi build binary Go + bundle React + APK Android

.PHONY: all build-web build-go run clean

all: build-web build-go

# Build Web Client (React -> static dist)
build-web:
	@echo "[build-web] Building React web client..."
	cd web-client && npm install && npm run build
	@echo "[build-web] Copying dist to core-engine/web-dist..."
	if exist web-client\dist\* (xcopy /E /I /Y web-client\dist core-engine\web-dist >nul)
	@echo "[build-web] Done."

# Build Go Binary
build-go:
	@echo "[build-go] Compiling Go core engine..."
	cd core-engine && go build -o lansync.exe ./cmd/lansync/
	@echo "[build-go] Done."

# Run Core Engine locally
run:
	@echo "[run] Starting LAN-Sync core engine..."
	cd core-engine && go run ./cmd/lansync/

# Clean build artifacts
clean:
	@echo "[clean] Removing build artifacts..."
	if exist core-engine\lansync.exe del core-engine\lansync.exe
	if exist core-engine\web-dist rmdir /S /Q core-engine\web-dist
	if exist web-client\node_modules rmdir /S /Q web-client\node_modules
	@echo "[clean] Done."