# RStudio Mode: site profile injected through the R_PROFILE environment variable.
# 1. sources the real site profile (and any R_PROFILE the user had), so nothing is lost;
# 2. points httpgd at the host/port/token the Plots pane expects;
# 3. records every top-level command in the file the History pane reads;
# 4. feeds the RStudio panes (Environment, Help, Viewer, Files, Packages): a state file written after
#    every top-level command, an event log (help pages, htmlwidgets, Shiny apps) and a small JSON
#    endpoint on R's own help server, which the extension calls while R is idle at the prompt.
# Everything is wrapped so that a failure here can never break an R session.

# The value of local() is the handler for failed / interrupted commands, registered at the end (top level).
(function(h) {
  # globalCallingHandlers() only works at top level, with no handler on the stack.
  if (is.function(h) && exists("globalCallingHandlers", envir = baseenv(), inherits = FALSE)) {
    globalCallingHandlers(error = h, interrupt = h)
  }
  invisible()
})(local({
  site_file <- Sys.getenv("R_PROFILE")  # this file; R_PROFILE is restored just below
  try(silent = TRUE, {
    # R_PROFILE replaces Rprofile.site, so source what it replaced: the profile the user had
    # in R_PROFILE (stashed by the extension), else R's own site profile.
    prev <- Sys.getenv("RSTUDIO_MODE_PREV_R_PROFILE", "")
    site <- if (nzchar(prev)) prev else file.path(R.home("etc"), "Rprofile.site")
    if (file.exists(site)) sys.source(site, envir = baseenv(), keep.source = FALSE)
    # R reads R_PROFILE once at startup: restore it so child R processes do not load this file.
    if (nzchar(prev)) Sys.setenv(R_PROFILE = prev) else Sys.unsetenv("R_PROFILE")
  })

  # --- 2. httpgd ---------------------------------------------------------------
  try(silent = TRUE, {
    port <- suppressWarnings(as.integer(Sys.getenv("RSTUDIO_MODE_HGD_PORT", "")))
    token <- Sys.getenv("RSTUDIO_MODE_HGD_TOKEN", "")
    if (!is.na(port) && port > 0L) {
      options(httpgd.port = port)
      if (nzchar(token)) options(httpgd.token = token)
      options(httpgd.host = "127.0.0.1")
    }
  })

  # --- 3. history --------------------------------------------------------------
  # RStudio's History pane lists the lines as typed (comments, pipes and formatting kept), including
  # commands that failed. With readline (R in a terminal), the lines typed since the last check are read
  # back with savehistory() after every top-level command and when a command fails or is interrupted
  # (task callbacks do not run then). Without readline (e.g. radian), the deparsed expression is used.
  rhist <- NULL
  try(silent = TRUE, {
    hist_file <- Sys.getenv("RSTUDIO_MODE_HISTORY", "")
    if (nzchar(hist_file) && interactive()) {
      rhist <- new.env()
      esc <- function(x) gsub("\n", "\\n", gsub("\\", "\\\\", x, fixed = TRUE), fixed = TRUE)
      rhist$tmp <- file.path(tempdir(), "rstudio-mode-history")
      rhist$last <- NULL
      rhist$readline <- NA  # readline history available? decided by baseline()
      rhist$append <- function(lines) {
        lines <- lines[!is.na(lines) & nzchar(trimws(lines)) & !startsWith(lines, ".rs$nb(")]  # notebook chunks record their code
        if (!length(lines)) return(invisible())
        con <- suppressWarnings(file(hist_file, open = "ab"))
        on.exit(close(con))
        writeBin(charToRaw(enc2utf8(paste0(esc(lines), "\n", collapse = ""))), con)
      }
      rhist$saved <- function() tryCatch({
        utils::savehistory(rhist$tmp)
        readLines(rhist$tmp, warn = FALSE)
      }, error = function(e) NULL, warning = function(w) NULL)
      # what readline already holds at startup (e.g. a restored .Rhistory) is not new
      rhist$baseline <- function() {
        cur <- rhist$saved()
        rhist$readline <- !is.null(cur)
        rhist$last <- cur
      }
      rhist$sync <- function() {
        cur <- rhist$saved()
        if (is.null(cur)) return(FALSE)
        last <- rhist$last
        rhist$last <- cur
        L <- length(last)
        C <- length(cur)
        new <- cur
        if (L) {
          # readline keeps a sliding window (R_HISTSIZE lines): find where the old tail starts in cur
          s <- 0L
          while (s < L) {
            k <- L - s
            if (k <= C && identical(cur[seq_len(k)], last[(s + 1L):L])) break
            s <- s + 1L
          }
          new <- if (s < L) cur[seq_len(C - (L - s)) + (L - s)] else utils::tail(cur, 50L)
        }
        rhist$append(new)
        TRUE
      }
      addTaskCallback(function(expr, value, ok, visible) {
        tryCatch({
          if (is.na(rhist$readline)) rhist$baseline()  # .First did not run
          else if (rhist$readline && rhist$sync()) return(TRUE)
          rhist$append(paste(deparse(expr, width.cutoff = 500L), collapse = "\n"))
        }, error = function(e) NULL)
        TRUE
      }, name = "rstudio-mode-history")
    }
  })

  init_panes <- NULL
  # --- 4. panes bridge ------------------------------------------------------------
  # All helpers live in one environment attached as "tools:rstudio-mode" (like RStudio's
  # "tools:rstudio"), so nothing is added to the global environment.
  try(silent = TRUE, {
    dir <- Sys.getenv("RSTUDIO_MODE_DIR", "")
    if (!nzchar(dir) || !interactive()) stop("no panes")
    rsm <- new.env()
    rsm$rsm <- rsm
    rsm$dir <- dir
    rsm$token <- Sys.getenv("RSTUDIO_MODE_TOKEN", "")
    rsm$history_append <- function(lines) if (is.environment(rhist)) rhist$append(lines)
    rsm$last_env <- ""
    rsm$last_state <- ""
    rsm$slow <- FALSE
    rsm$features_dir <- file.path(dirname(site_file), "features")
    rsm$commands <- list()  # R/features/*.R add rpc commands: commands$name <- function(q) <list>
    rsm$hooks <- list()     # ... and functions run after every top-level command: hooks$name <- function()

    # ---- JSON (no dependency) ----
    rsm$js <- function(x) {
      if (is.null(x)) return("null")
      if (is.list(x)) {
        nm <- names(x)
        parts <- vapply(x, rsm$js, "")
        if (!is.null(nm) && all(nzchar(nm))) {
          return(paste0("{", paste0(rsm$str(nm), ":", parts, collapse = ","), "}"))
        }
        return(paste0("[", paste(parts, collapse = ","), "]"))
      }
      # atomic vectors, vectorised; numbers are formatted without format() (options(OutDec = ",")
      # would make invalid JSON)
      array <- length(x) != 1L || !is.null(attr(x, "json_array"))
      if (is.factor(x)) x <- as.character(x)
      na <- is.na(x)
      v <- if (is.logical(x)) {
        ifelse(x, "true", "false")
      } else if (is.numeric(x)) {
        if (is.integer(x)) as.character(unclass(x)) else sprintf("%.15g", unclass(x))
      } else {
        rsm$str(as.character(x))
      }
      v[na | (is.numeric(x) & !is.finite(x))] <- "null"
      if (array) paste0("[", paste(v, collapse = ","), "]") else v
    }
    rsm$str <- function(s) {
      s <- enc2utf8(as.character(s))
      bad <- !validUTF8(s)  # e.g. latin1 bytes read without an encoding: gsub() would fail on them
      if (any(bad)) s[bad] <- iconv(s[bad], "latin1", "UTF-8")
      sp <- grepl("[\"\\\\\001-\037]", s, useBytes = TRUE)  # most strings need no escaping (fast path)
      if (any(sp)) {
        e <- s[sp]
        e <- gsub("\\", "\\\\", e, fixed = TRUE)
        e <- gsub("\"", "\\\"", e, fixed = TRUE)
        e <- gsub("\n", "\\n", e, fixed = TRUE)
        e <- gsub("\r", "\\r", e, fixed = TRUE)
        e <- gsub("\t", "\\t", e, fixed = TRUE)
        s[sp] <- gsub("[\001-\037]", " ", e, useBytes = TRUE)
      }
      paste0("\"", s, "\"")
    }
    rsm$arr <- function(x) { attr(x, "json_array") <- TRUE; x }
    rsm$write <- function(file, text) {
      path <- file.path(rsm$dir, file)
      tmp <- paste0(path, ".tmp")
      con <- suppressWarnings(file(tmp, open = "wb"))
      writeBin(charToRaw(enc2utf8(text)), con)
      close(con)
      suppressWarnings(file.rename(tmp, path))
    }
    rsm$emit <- function(type, ...) {
      try(silent = TRUE, {
        line <- rsm$js(list(type = type, time = as.numeric(Sys.time()), ...))
        con <- suppressWarnings(file(file.path(rsm$dir, "events.jsonl"), open = "ab"))
        on.exit(close(con))
        writeBin(charToRaw(enc2utf8(paste0(line, "\n"))), con)
      })
    }

    # ---- object summaries (RStudio's Environment pane) ----
    rsm$one_line <- function(x) {
      out <- tryCatch(utils::capture.output(utils::str(x, max.level = 0L, give.attr = FALSE,
        vec.len = 4L, nchar.max = 120L, width = 200L, strict.width = "cut")), error = function(e) "")
      s <- trimws(if (length(out)) out[[1L]] else "")
      if (nchar(s) > 300L) s <- paste0(substr(s, 1L, 300L), "...")
      s
    }
    # object.size() walks every string of a character vector (seconds for a data frame with 1e7 strings,
    # after every command): estimate long character vectors from a sample, recursing into data frames
    # and plain lists.
    rsm$size <- function(x, depth = 0L) {
      if (is.character(x) && length(x) > 1e5L) {
        n <- length(x)
        return(round(as.numeric(utils::object.size(.subset(x, seq_len(1e4L)))) * n / 1e4L))
      }
      if (depth < 2L && is.list(x) && (!is.object(x) || is.data.frame(x)) && length(x) <= 1000L) {
        sk <- x  # the list without its elements (attributes() would expand compact row names)
        oldClass(sk) <- NULL
        sk[] <- list(NULL)
        tot <- as.numeric(utils::object.size(sk))
        if (is.object(x)) tot <- tot + as.numeric(utils::object.size(structure(list(), class = oldClass(x)))) - 48
        for (i in seq_along(x)) tot <- tot + rsm$size(.subset2(x, i), depth + 1L)
        return(tot)
      }
      as.numeric(utils::object.size(x))
    }
    rsm$is_data <- function(x) is.data.frame(x) || is.matrix(x) || (is.array(x) && length(dim(x)) == 2L)
    rsm$summary <- function(name, env) {
      if (bindingIsActive(name, env)) {
        return(list(name = name, group = "values", cls = "active binding", type = "active",
          length = 1L, size = 0, value = "<Active binding>", expandable = FALSE))
      }
      x <- get(name, envir = env, inherits = FALSE)
      cls <- class(x)[[1L]]
      type <- typeof(x)
      len <- tryCatch(length(x), error = function(e) NA_integer_)
      size <- tryCatch(rsm$size(x), error = function(e) NA_real_)
      group <- "values"
      expandable <- FALSE
      value <- ""
      if (is.function(x)) {
        group <- "functions"
        args <- tryCatch(names(formals(args(x))), error = function(e) NULL)
        value <- paste0("function (", paste(args, collapse = ", "), ")")
      } else if (is.data.frame(x)) {
        group <- "data"
        expandable <- TRUE
        value <- sprintf("%d obs. of %d variable%s", nrow(x), ncol(x), if (ncol(x) == 1L) "" else "s")
      } else if (rsm$is_data(x)) {
        group <- "data"
        value <- rsm$one_line(x)
      } else if (is.environment(x)) {
        value <- "<environment>"
        expandable <- TRUE
      } else if (isS4(x)) {
        value <- sprintf("Formal class %s", cls)
        expandable <- TRUE
      } else if (is.null(x)) {
        value <- "NULL"
      } else if (is.atomic(x) && len == 1L && is.null(attributes(x))) {
        value <- if (is.character(x)) encodeString(x, quote = "\"") else format(x)
        if (nchar(value) > 300L) value <- paste0(substr(value, 1L, 300L), "...")
      } else if (is.list(x)) {
        value <- if (inherits(x, "list") || identical(cls, "list")) sprintf("List of %d", len) else rsm$one_line(x)
        if (!nzchar(value)) value <- sprintf("List of %d", len)
        expandable <- len > 0L
      } else {
        value <- rsm$one_line(x)
      }
      if (!nzchar(value)) value <- paste0("<", cls, ">")
      dims <- if (!is.null(dim(x)) && length(dim(x)) == 2L) rsm$arr(as.integer(dim(x))) else NULL
      list(name = name, group = group, cls = cls, type = type, length = len, size = size,
        value = value, expandable = expandable, dims = dims)
    }
    rsm$env_list <- function(env, limit = 2000L) {
      nms <- sort(ls(env, all.names = FALSE))
      truncated <- length(nms) > limit
      if (truncated) nms <- nms[seq_len(limit)]
      objs <- lapply(nms, function(n) tryCatch(rsm$summary(n, env), error = function(e)
        list(name = n, group = "values", cls = "?", type = "?", length = NA, size = NA,
          value = paste0("<error: ", conditionMessage(e), ">"), expandable = FALSE)))
      list(objects = objs, truncated = truncated)
    }
    rsm$str_lines <- function(x) {
      out <- tryCatch(utils::capture.output(utils::str(x, max.level = 1L, give.attr = FALSE,
        list.len = 200L, vec.len = 4L, nchar.max = 120L, width = 200L, strict.width = "cut")),
        error = function(e) character())
      if (is.environment(x)) out <- utils::capture.output(print(ls(x)))
      if (length(out) > 1L) out <- out[-1L]
      out <- sub("^ ", "", out)
      utils::head(out, 300L)
    }

    # ---- state written after every top-level command ----
    rsm$state <- function() {
      pk <- search()
      pk <- sub("^package:", "", pk[startsWith(pk, "package:")])
      list(
        pid = Sys.getpid(),
        version = paste(R.version$major, R.version$minor, sep = "."),
        wd = normalizePath(getwd(), "/", mustWork = FALSE),
        home = normalizePath("~", "/", mustWork = FALSE),
        tempdir = normalizePath(tempdir(), "/", mustWork = FALSE),
        libPaths = rsm$arr(normalizePath(.libPaths(), "/", mustWork = FALSE)),
        attached = rsm$arr(pk),
        loaded = rsm$arr(loadedNamespaces()),
        helpPort = tryCatch(tools:::httpdPort(), error = function(e) 0L),
        searchPath = rsm$arr(search())
      )
    }
    rsm$update <- function() {
      st <- rsm$js(rsm$state())
      if (!identical(st, rsm$last_state)) {
        rsm$last_state <- st
        rsm$write("state.json", st)
      }
      t0 <- proc.time()[["elapsed"]]
      env <- rsm$js(rsm$env_list(globalenv()))
      if (!identical(env, rsm$last_env)) {
        rsm$last_env <- env
        rsm$write("env.json", env)
      }
      rsm$slow <- proc.time()[["elapsed"]] - t0 > 1
    }

    # ---- help / viewer / browser routing ----
    rsm$help_path <- function(file) {
      pkg <- basename(dirname(dirname(file)))
      paste0("/library/", pkg, "/html/", basename(file), ".html")
    }
    rsm$print_help <- function(x, ...) {
      if (length(x) >= 1L && is.character(x)) {
        if (length(x) > 1L) {
          # several matches: R's own "Help on topic ..." chooser page
          topic <- attr(x, "topic")
          rsm$emit("help", path = paste0("/library/NULL/help/", utils::URLencode(as.character(topic), reserved = TRUE)))
        } else {
          rsm$emit("help", path = rsm$help_path(x[[1L]]))
        }
      } else {
        utils:::print.help_files_with_topic(x, ...)
      }
      invisible(x)
    }
    rsm$print_hsearch <- function(x, ...) {
      rsm$emit("help", path = paste0("/doc/html/Search?pattern=", utils::URLencode(x$pattern, reserved = TRUE),
        "&title=1&keyword=1&alias=1"))
      invisible(x)
    }
    rsm$route <- function(url, kind) {
      if (!is.character(url)) {
        real <- NULL
        grab <- function(u, ...) real <<- u
        op <- options(viewer = grab, page_viewer = grab, browser = grab)
        on.exit(options(op))
        print(url)
        url <- real
        if (!is.character(url)) return(invisible(NULL))
      }
      url <- url[[1L]]
      hp <- tryCatch(tools:::httpdPort(), error = function(e) 0L)
      m <- regmatches(url, regexec("^https?://(127\\.0\\.0\\.1|localhost):([0-9]+)(/.*)?$", url))[[1L]]
      if (length(m) && hp > 0L && identical(as.integer(m[[3L]]), as.integer(hp))) {
        p <- if (nzchar(m[[4L]])) m[[4L]] else "/doc/html/index.html"
        rsm$emit("help", path = p)
        return(invisible(NULL))
      }
      path <- sub("^file://", "", url)
      if (!grepl("^[a-z]+://", path) && file.exists(path)) {
        path <- normalizePath(path, "/", mustWork = TRUE)
        if (grepl("\\.html?$", path, ignore.case = TRUE)) {
          rsm$emit("viewer", url = path, local = TRUE, kind = kind)
        } else {
          rsm$emit("open", url = path, local = TRUE)
        }
        return(invisible(NULL))
      }
      if (length(m)) {
        rsm$emit("viewer", url = url, local = FALSE, kind = kind)
      } else {
        rsm$emit("open", url = url, local = FALSE)
      }
      invisible(NULL)
    }
    rsm$viewer <- function(url, height = NULL) rsm$route(url, "viewer")
    rsm$page_viewer <- function(url, title = NULL, ...) rsm$route(url, "page")
    rsm$browser <- function(url, ...) rsm$route(url, "browser")

    # The R extension's sess helper (loaded from R_PROFILE_USER, re-run when it reconnects) installs its
    # own viewer, browser and help hooks and a plot device that opens an "R Plot" editor tab. Take them
    # over after every command, so a reconnect cannot bring its tabs back.
    rsm$strip_device <- function() {
      dev <- getOption("device")
      if (!is.function(dev) || !nzchar(Sys.getenv("RSTUDIO_MODE_HGD_PORT", ""))) return(invisible())
      is_notify <- function(e) is.call(e) && identical(e[[1L]], as.name("notify_client")) &&
        length(e) > 1L && identical(e[[2L]], "httpgd")
      b <- body(dev)
      if (is.call(b) && identical(b[[1L]], as.name("{")) && any(vapply(as.list(b)[-1L], is_notify, NA))) {
        body(dev) <- as.call(c(as.name("{"), Filter(Negate(is_notify), as.list(b)[-1L])))
        options(device = dev)
      }
    }
    rsm$enforce <- function() {
      try(rsm$strip_device(), silent = TRUE)
      if (!identical(getOption("viewer"), rsm$viewer)) options(viewer = rsm$viewer)
      if (!identical(getOption("page_viewer"), rsm$page_viewer)) options(page_viewer = rsm$page_viewer)
      if (!identical(getOption("browser"), rsm$browser)) options(browser = rsm$browser)
      if (!identical(getOption("help_type"), "html")) options(help_type = "html")
      us <- asNamespace("utils")
      cur <- tryCatch(utils::getS3method("print", "help_files_with_topic"), error = function(e) NULL)
      if (!identical(cur, rsm$print_help)) registerS3method("print", "help_files_with_topic", rsm$print_help, envir = us)
      cur <- tryCatch(utils::getS3method("print", "hsearch"), error = function(e) NULL)
      if (!identical(cur, rsm$print_hsearch)) registerS3method("print", "hsearch", rsm$print_hsearch, envir = us)
    }

    # ---- JSON endpoint on R's help server: http://127.0.0.1:<port>/custom/rsm/<cmd>?token=... ----
    rsm$reply <- function(obj, status = 200L) {
      list(payload = rsm$js(obj), "content-type" = "application/json; charset=utf-8",
        headers = c("Cache-Control: no-store"), "status code" = status)
    }
    rsm$find_env <- function(name) {
      if (is.null(name) || !nzchar(name) || identical(name, "R_GlobalEnv") || identical(name, ".GlobalEnv")) {
        return(globalenv())
      }
      i <- match(name, search())
      if (is.na(i)) stop("no environment ", name)
      as.environment(i)
    }
    rsm$handler <- function(path, query, ...) {
      tryCatch({
        q <- as.list(query)
        if (!nzchar(rsm$token) || !identical(q$token, rsm$token)) return(rsm$reply(list(error = "forbidden"), 403L))
        cmd <- sub("^/custom/rsm/?", "", path)
        res <- switch(cmd,
          ping = list(ok = TRUE),
          env = {
            e <- rsm$find_env(q$env)
            c(rsm$env_list(e), list(env = if (is.null(q$env)) ".GlobalEnv" else q$env))
          },
          str = {
            e <- rsm$find_env(q$env)
            x <- get(q$name, envir = e, inherits = FALSE)
            list(name = q$name, lines = rsm$arr(rsm$str_lines(x)))
          },
          help = {
            topic <- q$topic
            pkg <- q$package
            h <- if (!is.null(pkg) && nzchar(pkg)) {
              utils::help((topic), package = (pkg), help_type = "html")
            } else {
              utils::help((topic), help_type = "html")
            }
            if (length(h) == 1L) list(path = rsm$help_path(h[[1L]]))
            else if (length(h) > 1L) list(path = paste0("/library/NULL/help/", utils::URLencode(topic, reserved = TRUE)))
            else list(path = paste0("/doc/html/Search?pattern=", utils::URLencode(topic, reserved = TRUE), "&title=1&keyword=1&alias=1"))
          },
          topics = {
            pat <- if (is.null(q$q)) "" else q$q
            hits <- if (nzchar(pat)) utils::head(sort(unique(utils::apropos(paste0("^", gsub("([.\\\\|()\\[{^$*+?])", "\\\\\\1", pat))))), 50L) else character()
            list(topics = rsm$arr(hits))
          },
          state = { rsm$update(); rsm$state() },
          if (is.function(rsm$commands[[cmd]])) rsm$commands[[cmd]](q) else stop("unknown command ", cmd))
        rsm$reply(res)
      }, error = function(e) rsm$reply(list(error = conditionMessage(e)), 500L))
    }

    attach(NULL, name = "tools:rstudio-mode", pos = length(search()) - 1L, warn.conflicts = FALSE)
    assign(".rs", rsm, envir = as.environment("tools:rstudio-mode"))

    # after every top-level command (and after a failed or interrupted one, see on_abort below)
    rsm$after <- function() {
      try(rsm$enforce(), silent = TRUE)
      try(rsm$update(), silent = TRUE)
      for (h in rsm$hooks) try(h(), silent = TRUE)
    }
    init_panes <- function() {
      try(silent = TRUE, {
        suppressMessages(tools::startDynamicHelp(NA))
        assign("rsm", rsm$handler, envir = tools:::.httpd.handlers.env)
      })
      # Feature files are evaluated inside the bridge environment (they see rsm's helpers as `rsm`, `emit`, ...).
      for (f in sort(list.files(rsm$features_dir, pattern = "\\.R$", full.names = TRUE))) {
        tryCatch(sys.source(f, envir = rsm, keep.source = FALSE),
          error = function(e) message("rstudio-mode: ", basename(f), ": ", conditionMessage(e)))
      }
      rsm$started <- TRUE
      rsm$after()
      addTaskCallback(function(expr, value, ok, visible) {
        rsm$after()
        TRUE
      }, name = "rstudio-mode-panes")
    }
  })

  # --- 5. startup ------------------------------------------------------------------
  # The panes start in .First (after the profiles, once the help server can be started). The user's
  # .Rprofile is sourced after this file and may define its own .First, which would silently replace
  # ours: .First is an active binding that keeps the user's function and runs it after ours.
  try(silent = TRUE, {
    if (!is.null(rhist) || is.function(init_panes)) {
      user_first <- NULL
      start <- function() {
        try(rm(".First", envir = globalenv()), silent = TRUE)
        if (is.function(user_first)) assign(".First", user_first, envir = globalenv())
        if (!is.null(rhist)) try(rhist$baseline(), silent = TRUE)
        # RStudio always has a CRAN mirror; plain R asks ("@CRAN@"). A mirror set in .Rprofile wins.
        try(silent = TRUE, {
          repos <- getOption("repos")
          if (identical(unname(repos["CRAN"]), "@CRAN@")) {
            repos[["CRAN"]] <- "https://cran.rstudio.com/"
            options(repos = repos)
          }
        })
        if (is.function(init_panes)) try(init_panes(), silent = TRUE)
        if (is.function(user_first)) user_first()
        invisible()
      }
      makeActiveBinding(".First", function(v) if (missing(v)) start else user_first <<- v, globalenv())
    }
  })

  # Task callbacks do not run when a command fails or is interrupted: catch up from a global calling
  # handler (registered at the top of this file). It only sees conditions nobody else handled.
  if (is.null(rhist) && !is.function(init_panes)) return(NULL)
  function(cond) {
    if (sys.nframe() > 200L) return(invisible())  # e.g. infinite recursion: do nothing that could fail
    tryCatch({
      if (!is.null(rhist) && isTRUE(rhist$readline)) rhist$sync()
      if (is.function(init_panes) && is.function(rsm$after) && isTRUE(rsm$started)) {
        rsm$emit("console.abort")
        rsm$after()
      }
    }, error = function(e) NULL)
    invisible()
  }
}))
