# Global / Project Options (lib/features/options.js): the options that are R behaviour.
# Evaluated once at console startup inside the bridge environment (see FEATURES.md). Settings arrive as
# environment variables set by the extension (api.setREnv):
#   RSTUDIO_MODE_CRAN            primary CRAN repository URL ("" = leave R's / .Rprofile's choice alone)
#   RSTUDIO_MODE_SECURE_DL       "1" = use secure download method (libcurl, https CRAN URL)
#   RSTUDIO_MODE_SAVE_HISTORY    "1" = always save the console history (.Rhistory) when R exits
#   RSTUDIO_MODE_DEFAULT_WD      default working directory (only set when no folder/project is open)
#   RSTUDIO_MODE_PYTHON          Python interpreter for reticulate (RETICULATE_PYTHON), unless already set
# All names here are prefixed opt_ to stay out of the other features' way. Nothing is printed.

opt_apply_repos <- function(cran, secure) {
  secure <- identical(secure, "1")
  if (is.character(cran) && length(cran) == 1L && nzchar(cran)) {
    if (secure) cran <- sub("^http://", "https://", cran)
    if (!grepl("/$", cran)) cran <- paste0(cran, "/")
    repos <- getOption("repos")
    if (is.null(repos) || !length(repos)) repos <- character()
    repos[["CRAN"]] <- cran
    options(repos = repos)
  }
  if (secure && isTRUE(capabilities("libcurl"))) {
    options(download.file.method = "libcurl")
  }
  invisible()
}

opt_history_file <- local({
  f <- Sys.getenv("R_HISTFILE", "")
  if (!nzchar(f)) f <- ".Rhistory"
  f <- path.expand(f)
  # R resolves a relative R_HISTFILE against the directory it started in: remember it now.
  if (!grepl("^(/|[A-Za-z]:)", f)) f <- file.path(getwd(), f)
  f
})

try(silent = TRUE, opt_apply_repos(Sys.getenv("RSTUDIO_MODE_CRAN", ""), Sys.getenv("RSTUDIO_MODE_SECURE_DL", "1")))

try(silent = TRUE, {
  py <- Sys.getenv("RSTUDIO_MODE_PYTHON", "")
  if (nzchar(py) && !nzchar(Sys.getenv("RETICULATE_PYTHON", "")) && file.exists(path.expand(py))) {
    Sys.setenv(RETICULATE_PYTHON = path.expand(py))
  }
})

try(silent = TRUE, {
  wd <- Sys.getenv("RSTUDIO_MODE_DEFAULT_WD", "")
  if (nzchar(wd)) {
    wd <- path.expand(wd)
    if (dir.exists(wd)) setwd(wd)
  }
})

# "Always save history (even when not saving .RData)": R itself writes .Rhistory only when it saves the
# workspace. An exit finalizer writes it in every other case too (q("no"), q() answered "n", end of input).
opt_history_saver <- new.env()
try(silent = TRUE, reg.finalizer(opt_history_saver, function(e) {
  if (identical(Sys.getenv("RSTUDIO_MODE_SAVE_HISTORY", ""), "1")) {
    try(utils::savehistory(opt_history_file), silent = TRUE)
  }
}, onexit = TRUE))

# Live update from the Options dialog (Apply) while R is idle at the prompt.
commands$options_apply <- function(q) {
  if (!is.null(q$secure) || !is.null(q$cran)) {
    opt_apply_repos(if (is.null(q$cran)) "" else q$cran, if (is.null(q$secure)) "0" else q$secure)
  }
  if (!is.null(q$history)) Sys.setenv(RSTUDIO_MODE_SAVE_HISTORY = q$history)
  if (!is.null(q$python) && nzchar(q$python) && file.exists(path.expand(q$python))) {
    # reticulate binds its Python on first use; this only helps when it has not been initialised yet.
    Sys.setenv(RETICULATE_PYTHON = path.expand(q$python))
  }
  list(ok = TRUE, cran = unname(getOption("repos")[["CRAN"]]), method = getOption("download.file.method", ""))
}

commands$options_get <- function(q) {
  repos <- getOption("repos")
  list(
    cran = if ("CRAN" %in% names(repos)) unname(repos[["CRAN"]]) else "",
    method = as.character(getOption("download.file.method", "")),
    history = opt_history_file,
    python = Sys.getenv("RETICULATE_PYTHON", "")
  )
}
