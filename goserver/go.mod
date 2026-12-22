module academy

go 1.26.0

require (
	github.com/jackc/pgx/v5 v5.7.5
	github.com/ncruces/go-sqlite3 v0.39.0
)

require (
	github.com/jackc/pgpassfile v1.0.0 // indirect
	github.com/jackc/pgservicefile v0.0.0-20240606120523-5a60cdf6a761 // indirect
	github.com/ncruces/go-sqlite3-wasm/v6 v6.8.35500 // indirect
	github.com/ncruces/julianday v1.0.0 // indirect
	golang.org/x/crypto v0.60.0 // indirect
	golang.org/x/sys v0.51.0 // indirect
	golang.org/x/text v0.44.0 // indirect
)

replace golang.org/x/sys => github.com/golang/sys v0.51.0

replace golang.org/x/text => github.com/golang/text v0.44.0

replace golang.org/x/crypto => github.com/golang/crypto v0.60.0

replace golang.org/x/sync => github.com/golang/sync v0.25.0

replace gopkg.in/yaml.v3 => github.com/go-yaml/yaml v0.0.0-20220527083530-f6f7691b1fde

replace gopkg.in/check.v1 => github.com/go-check/check v0.0.0-20201130134442-10cb98267c6c
