-- Personal Neovim tweaks, shared across machines.
--
-- LazyVim imports every file in lua/plugins, so this one file is the whole
-- overlay. On macOS the repo's nvim config is symlinked and this comes with it.
-- On Omarchy only THIS file is symlinked into Omarchy's own config, so its
-- defaults and theme integration stay intact.
--
-- Keymaps live here rather than in lua/config/keymaps.lua because Omarchy owns
-- that file. Top-level code runs at import, which is early enough for keymaps.

-- Shared with VS Code and Cursor. The matching half is "vim.visualModeKeyBindings"
-- in ../../../editors/settings.json. Change one, change the other -- nothing in
-- either repo checks that they agree.
--
-- Not repeated here, because LazyVim already gives the same behaviour:
--   - leader is space         (VS Code: "vim.leader": " ")
--   - y and p use the system clipboard, via clipboard = "unnamedplus"
--     (VS Code: "vim.useSystemClipboard": true)

-- Move the selected lines up and down. This replaces visual-mode J, which
-- normally joins lines. That is on purpose: the same two keys do the same thing
-- in VS Code. LazyVim's <A-j> and <A-k> still work, so nothing is lost.
vim.keymap.set("v", "J", ":m '>+1<cr>gv=gv", { desc = "Move selection down" })
vim.keymap.set("v", "K", ":m '<-2<cr>gv=gv", { desc = "Move selection up" })

-- Plan docs from the pre-implementation-review skill. Work repos share the workspace's plans
-- dir (T_WORK is exported by .zshrc), personal repos keep their own. Both flags are needed,
-- not one: .claude/ is a dotfile AND the plans dir is gitignored, so either filter alone still
-- hides them. The picker's own <A-h>/<A-i> toggle the same two.
local function find_plan()
  local dir = vim.env.T_WORK and vim.fn.expand("~/Code/presentation/.claude/plans")
    or vim.fn.getcwd() .. "/.claude/plans"
  if vim.fn.isdirectory(dir) == 0 then
    vim.notify("No plans dir at " .. dir, vim.log.levels.WARN)
    return
  end
  Snacks.picker.files({ cwd = dir, hidden = true, ignored = true })
end

-- Dotfiles and gitignored files are both shown: repos keep lessons (and personal repos plans)
-- in .claude/, which is hidden AND (for plans/) gitignored. Dependency and cache folders are
-- excluded so they don't bury everything else. <A-h> and <A-i> still toggle each filter.
local IGNORED_BUT_NOISY = {
  "node_modules", ".venv", "venv", "__pycache__", ".git", "dist", "build", "coverage",
  ".next", ".turbo", ".cache", "*chrome_profile*", "runs",
}

local function find_files(root)
  return function()
    local cwd = root and LazyVim.root() or vim.fn.getcwd()
    Snacks.picker.files({ cwd = cwd, hidden = true, ignored = true, exclude = IGNORED_BUT_NOISY })
  end
end

-- denols returns hover docs as markdown with ```ts fences. Without this they render as
-- plain text.
vim.g.markdown_fenced_languages = { "ts=typescript" }

-- nv in .zshrc-herdr, which also names the path, reaches this tab's nvim here. The first
-- nvim in a tab takes it; a file left by a crashed nvim is reclaimed.
local herdr_sock = vim.env.HERDR_NVIM_SOCK
if herdr_sock and herdr_sock ~= "" then
  local ok, chan = pcall(vim.fn.sockconnect, "pipe", herdr_sock)
  if ok and chan > 0 then
    vim.fn.chanclose(chan)
  else
    vim.fn.mkdir(vim.fs.dirname(herdr_sock), "p", tonumber("700", 8))
    os.remove(herdr_sock)
    vim.fn.serverstart(herdr_sock)
  end
end

-- PR review tabs (HERDR_REVIEW, see nvim-lspconfig below): format-on-save would run the PR's
-- node_modules/.bin/prettier.
if vim.env.HERDR_REVIEW == "1" then
  vim.g.autoformat = false
end

return {
  {
    -- Keys live in the spec because LazyVim's own <leader>ff and <leader>fp (Projects) are
    -- registered by lazy.nvim after this file runs, and would win over a plain vim.keymap.set.
    "folke/snacks.nvim",
    keys = {
      { "<leader>ff", find_files(true), desc = "Find Files (Root Dir)" },
      { "<leader>fF", find_files(false), desc = "Find Files (cwd)" },
      { "<leader>fp", find_plan, desc = "Find plan" },
    },
  },
  {
    -- Eager on purpose. The LazyVim extra loads this on <leader>a* only, and until it
    -- loads there is no lock file in ~/.claude/ide/ -- so a Claude Code running in a
    -- separate terminal has nothing to find when you run /ide.
    "coder/claudecode.nvim",
    lazy = false,
  },
  {
    "sindrets/diffview.nvim",
    cmd = { "DiffviewOpen", "DiffviewFileHistory" },
  },
  {
    -- review-prs.js sets HERDR_REVIEW on PR review tabs: someone else's unread code. These
    -- servers run project code (eslint/tailwind/oxlint/svelte config, a committed
    -- node_modules/typescript, ruby-lsp bundling the PR's Gemfile, .rubocop.yml `require:`),
    -- so they stay off there. tsc stays on, but pinned to Mason's binary: its default
    -- root_dir runs <root>/node_modules/.bin/tsc --version to pick one.
    -- A function, not a table, so it runs after the extras have defined these servers.
    "neovim/nvim-lspconfig",
    opts = function(_, opts)
      if vim.env.HERDR_REVIEW ~= "1" then
        return
      end
      local lockfiles = { "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "bun.lock", "bun.lockb" }
      opts.servers = vim.tbl_deep_extend("force", opts.servers or {}, {
        eslint = { enabled = false },
        tailwindcss = { enabled = false },
        oxlint = { enabled = false },
        svelte = { enabled = false },
        ruby_lsp = { enabled = false },
        rubocop = { enabled = false },
        vtsls = { settings = { vtsls = { autoUseWorkspaceTsdk = false } } },
        tsc = {
          cmd = { vim.fn.stdpath("data") .. "/mason/bin/tsc", "--lsp", "--stdio" },
          root_dir = function(bufnr, on_dir)
            if vim.fs.root(bufnr, { "deno.json", "deno.jsonc" }) then
              return
            end
            on_dir(vim.fs.root(bufnr, { lockfiles, ".git" }) or vim.fn.getcwd())
          end,
        },
      })
    end,
  },
  {
    -- LazyVim's typescript extra only sets up vtsls, and vtsls refuses to attach when a
    -- deno.json is nearer than a package-manager lock file. Without denols a Deno repo
    -- gets no TypeScript diagnostics at all.
    --
    -- mason = false so the deno pinned by the repo's .mise.toml is the one that runs;
    -- Mason would install a second, unpinned copy.
    "neovim/nvim-lspconfig",
    opts = {
      servers = {
        denols = { mason = false },
      },
    },
  },
  {
    -- mason = false: each mise Ruby carries its own ruby-lsp gem, which bundles against the
    -- project, so RuboCop/Standard and the Rails addon match the repo. It
    -- already lints with that RuboCop; the extra's separate rubocop server would report twice.
    "neovim/nvim-lspconfig",
    opts = {
      servers = {
        ruby_lsp = { mason = false },
        rubocop = { enabled = false },
      },
    },
  },
  {
    -- Ruby formats through ruby-lsp and the bundle's RuboCop. conform's rubocop is whichever
    -- one is on PATH, which misses the project's plugins. A function, as for nvim-lint below.
    "stevearc/conform.nvim",
    opts = function(_, opts)
      opts.formatters_by_ft.ruby = {}
    end,
  },
  {
    -- A function: an empty list in an opts table deep-merges back to the extra's list.
    "mfussenegger/nvim-lint",
    opts = function(_, opts)
      opts.linters_by_ft.markdown = {}
    end,
  },
  {
    "nvim-neo-tree/neo-tree.nvim",
    opts = {
      filesystem = {
        filtered_items = {
          hide_dotfiles = false,
          hide_gitignored = false,
        },
      },
    },
  },
}
