# ChaiGPT AI Image Studio - Provider Assessment

Date: 2026-12-05

## Primary provider

**Pollinations** is the primary image-generation provider.

Approved live endpoint:

- `POST https://gen.pollinations.ai/v1/images/generations`
- `POST https://gen.pollinations.ai/v1/images/edits`

Default model pins:

- Text-to-image: `tongyi-mai/z-image-turbo`
- Source editing: `microsoft/mai-image-2.7-flash`

Optional environment overrides:

- `POLLINATIONS_IMAGE_MODEL`
- `POLLINATIONS_IMAGE_EDIT_MODEL`

## Verified capabilities

- Text-to-image: verified through a live 1024x1024 test.
- Source-image editing: verified through a live edit test that preserved the source composition and added a red scarf.
- Multiple variations: verified through one live browser request returning two distinct outputs.
- Output parsing: Pollinations OpenAI-compatible responses may contain base64 JPEG bytes even when PNG is requested. ChaiGPT detects PNG/JPEG/WebP magic bytes and stores the actual MIME type.
- Background/transparent output: supported by the Pollinations image catalog/API for compatible models. Exact segmentation remains model-dependent.
- PNG/WebP: supported as requested output formats in the UI and API guard.
- Variations: Pollinations generation/edit responses currently expose at most one image per provider call, so ChaiGPT creates up to four seed-varied provider calls.

## Credential and billing

- `POLLINATIONS_API_KEY` is a server-only secret key.
- Authentication is through `Authorization: Bearer` or the `key` query parameter.
- The key must not be placed in browser code or `NEXT_PUBLIC_*` variables.
- Account balance was not checked through the account endpoint because that endpoint requires account permissions; live generation and edit requests successfully used the supplied key.

## Security requirements

- Provider credentials remain server-side.
- Provider URLs are not returned to browser code.
- Source images are loaded only from owned attachments or validated direct uploads.
- Provider output bytes are validated and stored through the private storage provider.
- Output URL fallback is restricted to HTTPS hosts under `pollinations.ai`.

## Official sources

- Pollinations API: https://gen.pollinations.ai
- API guide and model catalog: https://gen.pollinations.ai/llms-full.txt
- Live image model catalog: https://gen.pollinations.ai/models
- OpenAPI schema: https://gen.pollinations.ai/openapi.json
