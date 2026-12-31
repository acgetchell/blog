# Blog development commands. Install just first, then run `just setup`.
set shell := ["bash", "-euo", "pipefail", "-c"]

actionlint_version := "1.7.12"
gitleaks_version := "8.30.1"
rumdl_version := "0.4.5"
taplo_version := "0.10.0"
typos_version := "1.53.0"
zizmor_version := "1.34.0"
zola_version := "0.23.6"

# Show the available commands.
_default:
    @just --list

# Install missing development tools with Homebrew and Cargo, then verify the setup.
setup:
    #!/usr/bin/env bash
    set -euo pipefail
    for tool in zola actionlint gitleaks; do
        command -v "$tool" >/dev/null || brew install "$tool"
    done
    command -v python3 >/dev/null || brew install python
    install_crate() {
        local bin="$1" crate="$2" version="$3"
        if ! command -v "$bin" >/dev/null; then
            cargo install --locked "$crate" --version "$version"
        fi
    }
    install_crate taplo taplo-cli {{ taplo_version }}
    install_crate rumdl rumdl {{ rumdl_version }}
    install_crate typos typos-cli {{ typos_version }}
    install_crate zizmor zizmor {{ zizmor_version }}
    just _verify-tools
    if [[ ! -f themes/DeepThought/theme.toml ]]; then
        echo "Missing DeepThought. Run git submodule update --init --recursive." >&2
        exit 1
    fi

_verify-tools: _ensure-rumdl _ensure-typos
    zola --version
    python3 --version
    actionlint -version
    taplo --version
    zizmor --version
    gitleaks version

# Check the sources and internal links without contacting external sites.
check: lint
    zola check --skip-external-links

# Check internal and external links on demand or in the weekly workflow.
check-links:
    zola check

# Check sources, internal links and security, then verify the production build.
ci: check security check-site

# Format the justfile and TOML, then apply automatic Markdown fixes.
fix: justfile-fmt toml-fmt markdown-fix

# Check formatting, workflows, configuration, Markdown and spelling.
lint: justfile-fmt-check action-lint toml-lint toml-fmt-check markdown-check spell-check

# Check Actions configuration offline and scan the working tree with redacted output.
security:
    zizmor --offline --no-progress --strict-collection .github/workflows .github/actions
    gitleaks dir --redact --no-banner .

# Send the full diff against the base and local edits to CodeRabbit. Check for private drafts first.
review base="origin/main": (_review ("--base=" + base))

# Send only uncommitted and untracked changes to CodeRabbit. Check for private drafts first.
review-uncommitted: (_review "--uncommitted")

_review scope:
    #!/usr/bin/env bash
    set -euo pipefail
    command -v jq >/dev/null || { echo "Install jq for CodeRabbit reviews." >&2; exit 1; }
    # Keep the events visible. A pending quote, a skipped review or a missing result must fail.
    coderabbit review --agent --include-untracked {{ quote(scope) }} </dev/null | tee /dev/stderr |
        jq -es '
            all(.[]; .type != "error" and .type != "action_required" and .status != "awaiting_confirmation")
            and ([.[] | select(.type == "complete")] |
                length == 1 and (.[0] |
                    .status == "review_completed" and (.outcome // "completed") == "completed"
                    and .findings == 0 and (.unreviewedFileCount // 0) == 0
                    and ((.unreviewedFiles // []) | length) == 0))
        ' >/dev/null

# Build the production site in public/.
build:
    zola build

# Check rendered pages, feeds and sitemap offline with the Python standard library.
check-site: build
    python3 -I scripts/check_site.py public

# Preview the blog locally with live reload.
serve:
    zola serve

# Preview drafts on localhost, keeping their search index out of public/.
drafts port="1112":
    #!/usr/bin/env bash
    set -euo pipefail
    # Each server owns its output. Zola requires --force to reuse it on live rebuilds.
    mkdir -p .zola-drafts
    output_dir="$(mktemp -d .zola-drafts/preview.XXXXXXXX)"
    trap 'rm -rf -- "$output_dir"' EXIT
    zola serve --drafts --interface 127.0.0.1 --port {{ quote(port) }} --output-dir "$output_dir" --force

action-lint:
    # actionlint 1.7.12 predates $/ references (rhysd/actionlint#711).
    actionlint -ignore '^specifying action "\$/\.github/actions/(run-just-ci|setup-zola)" in invalid format because ref is missing\.'

justfile-fmt:
    just --fmt

justfile-fmt-check:
    just --fmt --check

_ensure-rumdl:
    @if ! command -v rumdl >/dev/null || [[ "$(rumdl --version)" != "rumdl {{ rumdl_version }}" ]]; then \
        echo "Install rumdl with cargo install rumdl --version {{ rumdl_version }} --locked" >&2; exit 1; \
    fi

# Lint Markdown, including new posts that are not yet tracked by Git.
markdown-check: _ensure-rumdl
    rumdl check --deny-config-warnings .

# Apply automatic Markdown fixes.
markdown-fix: _ensure-rumdl
    rumdl check --deny-config-warnings --fix .

_ensure-typos:
    @if ! command -v typos >/dev/null || [[ "$(typos --version)" != "typos-cli {{ typos_version }}" ]]; then \
        echo "Install typos with cargo install typos-cli --version {{ typos_version }} --locked" >&2; exit 1; \
    fi

# Check spelling in the blog sources, including new posts.
spell-check: _ensure-typos
    typos --config typos.toml .

alias spell := spell-check

# Include new TOML files while respecting .gitignore and submodule boundaries.
toml_files := "git ls-files -z --cached --others --exclude-standard -- '*.toml'"

toml-fmt:
    {{ toml_files }} | xargs -0 taplo fmt

toml-fmt-check:
    {{ toml_files }} | xargs -0 taplo fmt --check

toml-lint:
    {{ toml_files }} | xargs -0 taplo lint

# Create a draft and open it in VS Code.
write title:
    #!/usr/bin/env bash
    set -euo pipefail

    if ! command -v code >/dev/null; then
        echo "❌ 'code' CLI not found. In VS Code run: Shell Command: Install \"code\" command in PATH." >&2
        exit 1
    fi

    title={{ quote(title) }}
    if [[ -z "${title// }" ]]; then
        echo "Usage: just write \"My Post Title\"" >&2
        exit 1
    fi
    safe_title=${title//\\/\\\\}
    safe_title=${safe_title//\"/\\\"}

    slug=$(printf '%s' "$title" \
        | iconv -t ascii//TRANSLIT \
        | tr '[:upper:]' '[:lower:]' \
        | tr -cs 'a-z0-9' '-' \
        | sed 's/^-//; s/-$//; s/--*/-/g')
    [[ -z "$slug" ]] && slug="post"

    today=$(date +%Y-%m-%d)
    datetime=$(date +"%Y-%m-%dT%H:%M:%S%z" | sed 's/\([0-9][0-9]\)\([0-9][0-9]\)$/\1:\2/')
    filepath="content/posts/${today}-${slug}.md"

    if [[ ! -f "$filepath" ]]; then
        printf '+++\n' >"$filepath"
        printf 'title = "%s"\n' "$safe_title" >>"$filepath"
        printf 'description = ""\n' >>"$filepath"
        printf 'date = %s\n' "$datetime" >>"$filepath"
        printf 'draft = true\n\n[taxonomies]\ntags = []\n\n[extra]\nmath = false\n+++\n\nYour markdown content goes here.\n' >>"$filepath"
    fi

    code "$filepath"
