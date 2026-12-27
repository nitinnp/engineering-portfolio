# Portfolio publishing

The [catalog](catalog.json) maps each case to a source directory and its entry file. The builder reads tracked files, assembles the code viewer and writes the download archive. The browser displays source as text. Each of the 20 guided examples uses the same validated controls as a manual run. The last six decisions are visible. Back one step restores the earlier input and result. A new run starts at the original fixture. Nothing is saved across reloads.

[GitHub Actions](../.github/workflows/verify.yml) builds the three interfaces and tests the examples before uploading a Pages artifact. Only the deployment job receives Pages write access. Run the following from a clean Git checkout after installing the dependencies described in [the verification guide](../VERIFICATION.md).

```sh
(cd mobile-booking && npm run build)
(cd react-operations && npm run build)
(cd angular-release-planner && npm run build -- --base-href ./)
python3 portfolio/build.py
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

Open [the local preview](http://localhost:8000). To review the catalog and generate the ZIP without building the interfaces, use the catalog-only flag. The live app links require the full build.
