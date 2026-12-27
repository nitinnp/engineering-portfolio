#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p .build
case "${1:-run}" in
    run)
        javac --release 17 -d .build src/*.java
        exec java -cp .build ClaimsApi "${2:-8080}" ;;
    test|test-http)
        javac --release 17 -d .build src/*.java test/*.java
        exec java -cp .build ClaimsApiTest "$1" ;;
    *)
        echo 'Usage: sh demo.sh [run [port] | test | test-http]' >&2
        exit 2 ;;
esac
