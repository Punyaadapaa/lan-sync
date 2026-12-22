# LAN-Sync
# Builds the React client, then the Go engine with that client embedded.

ifeq ($(OS),Windows_NT)
EXE := .exe
else
EXE :=
endif

.PHONY: all build-web build-go run clean

all: build-web build-go

build-web:
	@echo "[build-web] Building React web client..."
	cd web-client && npm install && npm run build
	@echo "[build-web] Copying dist to core-engine/web-dist..."
	mkdir -p core-engine/web-dist
	cp -R web-client/dist/. core-engine/web-dist/
	@echo "[build-web] Done."

build-go:
	@echo "[build-go] Compiling Go core engine..."
	cd core-engine && go build -o lansync$(EXE) ./cmd/lansync/
	@echo "[build-go] Done."

run:
	@echo "[run] Starting LAN-Sync core engine..."
	cd core-engine && go run ./cmd/lansync/

clean:
	@echo "[clean] Removing build artifacts..."
	rm -f core-engine/lansync core-engine/lansync.exe
	rm -rf web-client/node_modules
	find core-engine/web-dist -mindepth 1 ! -name .gitkeep -delete
	@echo "[clean] Done."
