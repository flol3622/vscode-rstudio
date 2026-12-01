# Notebook feature: runs the chunks of R Markdown / Quarto documents and sends their output to the editor
# ("Chunk Output Inline"). The extension writes a request file (dir/nb/<id>.req) and runs  .rs$nb("<id>")  in the
# console. Code and text output are shown in the console too, as in RStudio.
# Events: emit("nb", id, kind = start | progress | text | message | warning | error | plot | data | html | end, ...)
# Evaluated inside the bridge environment: emit, js, arr, hooks, commands and rsm are in scope.

nb_plots <- new.env()

# conditions raised at the top level of the chunk carry our own eval() call
nb_top_call <- function(cl) is.null(cl) || any(grepl("exprs[[i]]", deparse(cl, nlines = 1L), fixed = TRUE)) ||
  any(grepl("^(withVisible\\(eval|nb_exec_|out\\$guard)", deparse(cl, nlines = 1L)))

nb_read_request <- function(id) {
  x <- readLines(file.path(dir, "nb", paste0(id, ".req")), encoding = "UTF-8", warn = FALSE)
  b <- match("", x)
  h <- x[seq_len(b - 1L)]
  req <- as.list(sub("^[^\t]*\t", "", h))
  names(req) <- sub("\t.*$", "", h)
  req <- lapply(req, function(v) gsub("\\n", "\n", v, fixed = TRUE))
  req$code <- x[-seq_len(b)]
  req
}

# chunk option as an R value: header options are R code; YAML-style ones (#| eval: false) may not be.
nb_opt <- function(req, name, default) {
  v <- req[[paste0("opt.", name)]]
  if (is.null(v)) {
    # opts_chunk$set() of the setup chunk
    if (isNamespaceLoaded("knitr")) {
      d <- tryCatch(knitr::opts_chunk$get(name), error = function(e) NULL)
      if (!is.null(d) && !(name %in% c("fig.width", "fig.height") && identical(as.numeric(d), 7))) return(d)
    }
    return(default)
  }
  if (tolower(v) %in% c("true", "yes")) return(TRUE)
  if (tolower(v) %in% c("false", "no")) return(FALSE)
  tryCatch(eval(parse(text = sub("^!expr\\s+", "", v)), globalenv()), error = function(e) v)
}

nb_num <- function(x, default) {
  x <- suppressWarnings(as.numeric(x))[1L]
  if (length(x) == 1L && is.finite(x) && x > 0) x else default
}

# ---- data frames: RStudio's paged tables ----
nb_type <- function(x) {
  if (is.factor(x)) return(if (is.ordered(x)) "ord" else "fctr")
  if (inherits(x, "POSIXt")) return("S3: POSIXct")
  if (inherits(x, "Date")) return("date")
  if (inherits(x, "difftime")) return("time")
  if (is.list(x)) return("list")
  switch(typeof(x), double = "dbl", integer = "int", character = "chr", logical = "lgl", complex = "cpl", class(x)[1L])
}
nb_table <- function(x, max_rows = 1000L, max_cols = 100L) {
  nr <- nrow(x)
  nc <- ncol(x)
  groups <- if (inherits(x, "grouped_df")) tryCatch(setdiff(names(attr(x, "groups")), ".rows"), error = function(e) NULL)
  rn <- NULL
  if (!inherits(x, "tbl_df") && !inherits(x, "data.table") && is.character(attr(x, "row.names"))) {
    rn <- attr(x, "row.names")
  } else if (!inherits(x, "tbl_df") && !inherits(x, "data.table") && is.integer(attr(x, "row.names")) && nr) {
    r0 <- row.names(x)[seq_len(min(nr, max_rows))]
    if (!identical(r0, as.character(seq_along(r0)))) rn <- r0
  }
  keep <- seq_len(min(nr, max_rows))
  cols <- lapply(seq_len(min(nc, max_cols)), function(j) {
    v <- tryCatch(x[[j]], error = function(e) rep(NA, nr))
    type <- nb_type(v)
    num <- is.numeric(v) && !is.factor(v) && !inherits(v, c("Date", "POSIXt", "difftime"))
    s <- tryCatch({
      if (is.matrix(v) || is.data.frame(v)) rep(paste0("<", class(v)[1L], "[", ncol(v), "]>"), length(keep)) else {
        v <- v[keep]
        if (is.list(v)) vapply(v, function(e) paste0("<", class(e)[1L], if (length(e) != 1L) paste0(" [", length(e), "]"), ">"), "")
        else if (num) format(v, digits = 7L, trim = TRUE)
        else as.character(v)
      }
    }, error = function(e) rep("?", length(keep)))
    s <- substr(as.character(s), 1L, 500L)
    list(name = as.character(names(x)[j]), type = type, num = num, values = arr(s))
  })
  list(nrow = nr, ncol = nc, rownames = if (is.null(rn)) NULL else arr(rn[keep]), groups = if (length(groups)) arr(groups) else NULL,
    cols = cols)
}
nb_table_title <- function(x) {
  what <- if (inherits(x, "grouped_df")) "grouped_df" else if (inherits(x, "tbl_df")) "tibble" else class(x)[1L]
  paste0(what, " [", nrow(x), " × ", ncol(x), "]")
}

# ---- one run: capture of output in order ----
nb_run <- function(req, body) {
  id <- req$id
  send <- function(kind, ...) emit("nb", id = id, kind = kind, ...)
  state <- new.env()
  state$ok <- TRUE
  state$total <- 0
  show_warn <- isTRUE(nb_opt(req, "warning", TRUE)) || is.numeric(nb_opt(req, "warning", TRUE))
  show_msg <- isTRUE(nb_opt(req, "message", TRUE))
  hidden <- identical(nb_opt(req, "include", TRUE), FALSE)
  results <- nb_opt(req, "results", "markup")
  if (identical(nb_opt(req, "output", TRUE), FALSE)) hidden <- TRUE
  show_text <- !hidden && !identical(results, "hide") && !identical(results, FALSE)
  show_fig <- !hidden && !identical(nb_opt(req, "fig.show", "asis"), "hide")
  limit <- 400000

  # text: everything printed, also shown in the console (split)
  con <- rawConnection(raw(0), "w")
  seen <- 0L
  depth <- sink.number()
  sink(con, split = TRUE)
  flush_text <- function() {
    while (sink.number() > depth + 1L) sink() # the code left a sink open
    v <- rawConnectionValue(con)
    if (length(v) > seen) {
      s <- rawToChar(v[(seen + 1L):length(v)][v[(seen + 1L):length(v)] != as.raw(0)])
      Encoding(s) <- if (l10n_info()[["UTF-8"]]) "UTF-8" else "unknown"
      seen <<- length(v)
      if (show_text && state$total < limit) {
        state$total <- state$total + nchar(s, "bytes")
        if (state$total >= limit) s <- paste0(substr(s, 1L, limit), "\n[output truncated]\n")
        send("text", text = s)
      }
    }
  }
  # print without sending (data frames: the table is sent instead)
  quiet <- function(expr) {
    flush_text()
    force(expr)
    seen <<- length(rawConnectionValue(con))
  }

  # plots: a png device with a display list; a snapshot of it after each expression (and before each new page)
  w <- nb_num(nb_opt(req, "fig.width", 7), 7)
  hh <- nb_opt(req, "fig.height", NULL)
  asp <- nb_opt(req, "fig.asp", NULL)
  hh <- if (!is.null(asp)) w * nb_num(asp, 0.618) else nb_num(hh, 5)
  res <- 192
  outdir <- req$outdir
  prev_dev <- grDevices::dev.cur()
  dev_file <- file.path(tempdir(), paste0("rsm-nb-", id, "-%03d.png"))
  new_png <- function(file) grDevices::png(file, width = w, height = hh, units = "in", res = res)
  plots <- state
  plots$dev <- NULL
  plots$n <- 0L
  plots$last <- NULL
  plots$fresh <- FALSE # a page was started since the last snapshot
  open_dev <- function() {
    ok <- tryCatch({
      new_png(dev_file)
      grDevices::dev.control(displaylist = "enable")
      TRUE
    }, error = function(e) FALSE)
    if (ok) plots$dev <- grDevices::dev.cur()
  }
  snapshot <- function() {
    if (is.null(plots$dev) || !(plots$dev %in% grDevices::dev.list())) return()
    cur <- grDevices::dev.cur()
    if (cur != plots$dev) grDevices::dev.set(plots$dev)
    on.exit(if (cur != plots$dev && cur %in% grDevices::dev.list()) grDevices::dev.set(cur))
    p <- tryCatch(grDevices::recordPlot(), error = function(e) NULL)
    if (is.null(p) || !length(p[[1L]])) return()
    if (!is.null(plots$last) && identical(p[[1L]], plots$last)) return()
    # only par()/layout() calls so far: nothing drawn
    calls <- vapply(p[[1L]], function(el) {
      s <- tryCatch(el[[2L]][[1L]], error = function(e) NULL)
      nm <- tryCatch(s$name, error = function(e) NULL)
      if (is.null(nm)) "" else as.character(nm)[1L]
    }, "")
    if (all(calls %in% c("C_layout", "C_par", "C_clip", "par", "layout", "palette", "palette2", "plot_new", "C_strWidth", "C_strHeight"))
      && !any(calls == "C_plot_new") && all(nzchar(calls))) return()
    plots$last <- p[[1L]]
    if (plots$fresh || plots$n == 0L) plots$n <- plots$n + 1L
    plots$fresh <- FALSE
    if (!show_fig) return()
    file <- file.path(outdir, sprintf("%s-%d.png", id, plots$n))
    ok <- tryCatch({
      new_png(file)
      d <- grDevices::dev.cur()
      on.exit(if (d %in% grDevices::dev.list()) grDevices::dev.off(d), add = TRUE, after = FALSE)
      grDevices::replayPlot(p)
      grDevices::dev.off(d)
      TRUE
    }, error = function(e) FALSE)
    if (ok && file.exists(file)) {
      flush_text()
      send("plot", file = file, n = plots$n, width = w * 96, height = hh * 96)
    }
  }
  before_page <- function(...) {
    if (!is.null(plots$dev) && grDevices::dev.cur() == plots$dev && is.null(plots$inside)) {
      plots$inside <- TRUE
      on.exit(plots$inside <- NULL)
      try(snapshot(), silent = TRUE)
      plots$fresh <- TRUE
      plots$last <- NULL
    }
  }
  hook_names <- c("before.plot.new", "before.grid.newpage")
  old_hooks <- lapply(hook_names, getHook)
  # base graphics: plot.new() starts a page only when the current layout is full (par(mfrow), layout())
  before_base <- function(...) {
    if (!is.null(plots$dev) && grDevices::dev.cur() == plots$dev && !isTRUE(graphics::par("page"))) return()
    before_page()
  }
  setHook(hook_names[1L], before_base, "append")
  setHook(hook_names[2L], before_page, "append")
  open_dev()

  finish <- function() {
    for (i in seq_along(hook_names)) setHook(hook_names[i], old_hooks[[i]], "replace")
    if (!is.null(plots$dev) && plots$dev %in% grDevices::dev.list()) try(grDevices::dev.off(plots$dev), silent = TRUE)
    unlink(Sys.glob(sub("%03d", "*", dev_file, fixed = TRUE)))
    if (prev_dev > 1L && prev_dev %in% grDevices::dev.list()) grDevices::dev.set(prev_dev)
    try(flush_text(), silent = TRUE)
    while (sink.number() > depth) sink()
    try(close(con), silent = TRUE)
  }
  on.exit({
    finish()
    send("end", ok = state$ok)
    if (!state$ok) emit("console.abort")
  })

  fail <- function(text) {
    flush_text()
    cat(text, "\n", sep = "", file = stderr())
    if (!hidden) send("error", text = text)
    if (is.null(req$opt.error) || !isTRUE(nb_opt(req, "error", FALSE))) state$ok <- FALSE  # knitr's own default is TRUE
  }
  out <- list(send = send, flush = flush_text, quiet = quiet, snapshot = snapshot, fail = fail, state = state, hidden = hidden,
    show_text = show_text, show_fig = show_fig,
    # after user code: the current device must be ours again (ggsave(), dev.off() pick another one)
    reset_dev = function() {
      if (is.null(plots$dev)) return()
      if (!(plots$dev %in% grDevices::dev.list())) { plots$n <- plots$n; open_dev(); plots$last <- NULL; plots$fresh <- TRUE }
      else if (grDevices::dev.cur() != plots$dev && grDevices::dev.cur() == prev_dev) grDevices::dev.set(plots$dev)
    },
    guard = function(expr) withCallingHandlers(expr,
      warning = function(w) {
        if (getOption("warn") >= 2) return() # becomes an error
        if (getOption("warn") < 0) return()
        flush_text()
        cl <- conditionCall(w)
        if (nb_top_call(cl)) cl <- NULL
        txt <- if (is.null(cl)) paste0("Warning: ", conditionMessage(w))
          else paste0("Warning in ", paste(deparse(cl, nlines = 1L), collapse = " "), " : ", conditionMessage(w))
        cat(txt, "\n", sep = "", file = stderr())
        if (show_warn && !hidden) send("warning", text = txt)
        tryInvokeRestart("muffleWarning")
      },
      message = function(m) {
        flush_text()
        cat(conditionMessage(m), file = stderr())
        if (show_msg && !hidden) send("message", text = conditionMessage(m))
        tryInvokeRestart("muffleMessage")
      }))
  body(out)
  invisible()
}

nb_is_html <- function(v) inherits(v, c("htmlwidget", "shiny.tag", "shiny.tag.list", "html", "datatables", "gt_tbl", "flextable", "kableExtra"))

nb_save_html <- function(v, req, k) {
  d <- file.path(req$outdir, sprintf("%s-html%d", req$id, k))
  dir.create(d, recursive = TRUE, showWarnings = FALSE)
  file <- file.path(d, "index.html")
  if (inherits(v, "gt_tbl")) v <- gt::as_raw_html(v)
  if (inherits(v, "flextable")) v <- flextable::htmltools_value(v)
  if (inherits(v, "kableExtra")) v <- htmltools::HTML(as.character(v))
  if (inherits(v, "htmlwidget")) htmlwidgets::saveWidget(v, file, selfcontained = FALSE, libdir = "lib")
  else htmltools::save_html(htmltools::browsable(htmltools::tagList(v)), file, libdir = "lib")
  h <- tryCatch(v$sizingPolicy$knitr$defaultHeight, error = function(e) NULL)
  h <- if (is.null(h)) tryCatch(v$height, error = function(e) NULL) else h
  list(file = file, height = if (is.numeric(h)) h else if (inherits(v, "htmlwidget")) 400 else 300)
}

nb_exec_r <- function(req, out) {
  first <- as.integer(req$line)
  exprs <- tryCatch(parse(text = enc2utf8(req$code), keep.source = TRUE, encoding = "UTF-8"),
    error = function(e) {
      msg <- sub("<text>:", "", conditionMessage(e), fixed = TRUE)
      out$fail(paste0("Error: ", msg))
      ln <- suppressWarnings(as.integer(sub("^(\\d+):.*", "\\1", strsplit(msg, "\n")[[1L]][1L])))
      out$send("errorline", line = first + (if (is.na(ln)) 1L else ln) - 1L)
      NULL
    })
  if (is.null(exprs)) return()
  refs <- attr(exprs, "srcref")
  html <- 0L
  done <- 0L
  for (i in seq_along(exprs)) {
    ref <- as.integer(refs[[i]])
    l1 <- ref[1L]
    l2 <- ref[3L]
    out$send("progress", from = first + l1 - 1L, to = first + l2 - 1L)
    src <- as.character(refs[[i]])
    # echo in the console, with the comments above the expression
    out$quiet({
      above <- if (l1 - 1L > done) req$code[(done + 1L):(l1 - 1L)] else character()
      above <- above[nzchar(trimws(above))]
      if (length(above)) cat(paste0(getOption("prompt"), above, "\n"), sep = "")
      cat(paste0(c(getOption("prompt"), rep(getOption("continue"), length(src) - 1L)), src, "\n"), sep = "")
    })
    done <- l2
    go <- tryCatch({
      out$guard({
        r <- withVisible(eval(exprs[[i]], globalenv()))
        if (r$visible) {
          v <- r$value
          if (is.data.frame(v) && !identical(nb_opt(req, "paged.print", TRUE), FALSE)) {
            out$quiet(print(utils::head(v, 10L)))
            if (out$show_text) {
              out$send("data", title = nb_table_title(v), table = nb_table(v))
            }
          } else if (nb_is_html(v) && requireNamespace("htmltools", quietly = TRUE)) {
            out$flush()
            html <- html + 1L
            s <- nb_save_html(v, req, html)
            if (!out$hidden) out$send("html", file = s$file, height = s$height, title = class(v)[1L])
          } else if (isS4(v)) methods::show(v)
          else print(v)
        }
      })
      TRUE
    }, error = function(e) {
      cl <- conditionCall(e)
      top <- nb_top_call(cl)
      out$fail(if (top) paste0("Error: ", conditionMessage(e))
        else paste0("Error in ", paste(deparse(cl, nlines = 1L), collapse = " "), " : ", conditionMessage(e)))
      out$send("errorline", line = first + l1 - 1L, to = first + l2 - 1L)
      FALSE
    }, interrupt = function(e) {
      out$fail("Interrupted")
      out$state$ok <- FALSE
      FALSE
    })
    out$reset_dev()
    out$flush()
    try(out$snapshot(), silent = TRUE)
    if (!isTRUE(go) && !out$state$ok) break
  }
}

# Other engines. Python: reticulate, in one session shared by all chunks. SQL: DBI. Shells and scripts: a process.
nb_exec_other <- function(req, out) {
  engine <- tolower(req$engine)
  code <- req$code
  out$send("progress", from = as.integer(req$line), to = as.integer(req$line) + length(code) - 1L)
  out$quiet(cat(paste0("# ", req$engine, " chunk\n", paste0("# ", code, collapse = "\n"), "\n")))
  run <- function(bin, args = character(), input = NULL, ext = "") {
    f <- tempfile(fileext = ext)
    on.exit(unlink(f))
    writeLines(enc2utf8(code), f, useBytes = TRUE)
    res <- suppressWarnings(system2(bin, c(args, shQuote(f)), stdout = TRUE, stderr = TRUE))
    if (length(res)) cat(res, sep = "\n")
    st <- attr(res, "status")
    if (!is.null(st) && st != 0) stop(req$engine, " exited with status ", st, call. = FALSE)
  }
  tryCatch(out$guard({
    if (engine == "python") {
      if (!requireNamespace("reticulate", quietly = TRUE)) {
        out$send("needpkg", pkg = "reticulate")
        stop("Executing Python chunks requires the 'reticulate' package.", call. = FALSE)
      }
      py_file <- file.path(req$outdir, paste0(req$id, "-py"))
      res <- nb_python(code, py_file)
      for (o in res) {
        if (o$kind == "text") cat(o$text)
        else if (o$kind == "plot") { out$flush(); if (out$show_fig) out$send("plot", file = o$file, n = 1000L + o$n, width = o$width, height = o$height) }
        else if (o$kind == "data") { out$flush(); v <- o$value; if (is.data.frame(v)) out$send("data", title = paste0("DataFrame [", nrow(v), " × ", ncol(v), "]"), table = nb_table(v)) }
        else if (o$kind == "error") out$fail(o$text)
      }
    } else if (engine == "sql") {
      cn <- nb_opt(req, "connection", NULL)
      if (is.null(cn)) stop("The 'connection' chunk option (DBI connection) is required for sql chunks", call. = FALSE)
      sql <- paste(code[!grepl("^\\s*(--\\s*\\|)", code)], collapse = "\n")
      if (requireNamespace("glue", quietly = TRUE) == FALSE) NULL
      if (grepl("^\\s*(select|with|show|describe|explain|pragma|values|from)\\b", gsub("--[^\n]*\n", "", paste0(sql, "\n")), ignore.case = TRUE)) {
        v <- DBI::dbGetQuery(cn, sql, n = 1000)
        ov <- nb_opt(req, "output.var", NULL)
        if (is.character(ov)) assign(ov, v, envir = globalenv())
        else { out$quiet(print(utils::head(v, 10L))); if (out$show_text) out$send("data", title = nb_table_title(v), table = nb_table(v)) }
      } else {
        n <- DBI::dbExecute(cn, sql)
        cat(n, "rows affected\n")
      }
    } else if (engine %in% c("bash", "sh", "zsh")) run(engine, ext = ".sh")
    else if (engine %in% c("perl", "ruby", "node", "awk", "sed", "lua", "julia", "php")) run(engine, ext = paste0(".", engine))
    else if (engine == "js" || engine == "css") cat("(", engine, " chunks run in the knitted document)\n", sep = "")
    else if (engine == "rcpp") {
      if (!requireNamespace("Rcpp", quietly = TRUE)) { out$send("needpkg", pkg = "Rcpp"); stop("Rcpp chunks require the 'Rcpp' package.", call. = FALSE) }
      Rcpp::sourceCpp(code = paste(code, collapse = "\n"), env = globalenv())
    } else if (engine == "stan") {
      if (!requireNamespace("rstan", quietly = TRUE)) { out$send("needpkg", pkg = "rstan"); stop("Stan chunks require the 'rstan' package.", call. = FALSE) }
      ov <- nb_opt(req, "output.var", NULL)
      if (is.null(ov)) stop("The 'output.var' chunk option is required for stan chunks", call. = FALSE)
      assign(as.character(ov), rstan::stan_model(model_code = paste(code, collapse = "\n")), envir = globalenv())
    } else stop("Chunks of type '", req$engine, "' cannot be run on their own; knit the document.", call. = FALSE)
  }), error = function(e) {
    out$fail(paste0("Error: ", conditionMessage(e)))
  }, interrupt = function(e) { out$fail("Interrupted"); out$state$ok <- FALSE })
}

nb_python <- function(code, prefix) {
  if (is.null(nb_plots$py)) {
    nb_plots$py <- reticulate::py_run_string(paste(c(
      "import ast as _ast, io as _io, sys as _sys, contextlib as _ctx, traceback as _tb",
      "def _rsm_run(code, prefix):",
      "    import __main__",
      "    out = []",
      "    buf = _io.StringIO()",
      "    def flush():",
      "        s = buf.getvalue(); buf.truncate(0); buf.seek(0)",
      "        if s: out.append(dict(kind='text', text=s))",
      "    def figs():",
      "        plt = _sys.modules.get('matplotlib.pyplot')",
      "        if plt is None: return",
      "        for num in plt.get_fignums():",
      "            f = plt.figure(num)",
      "            n = sum(1 for o in out if o['kind'] == 'plot') + 1",
      "            file = '%s%d.png' % (prefix, n)",
      "            w, h = f.get_size_inches()",
      "            f.savefig(file, dpi=192)",
      "            flush(); out.append(dict(kind='plot', file=file, n=n, width=float(w) * 96, height=float(h) * 96))",
      "            plt.close(f)",
      "    if 'matplotlib' not in _sys.modules:",
      "        import os; os.environ.setdefault('MPLBACKEND', 'Agg')",
      "    with _ctx.redirect_stdout(buf), _ctx.redirect_stderr(buf):",
      "        try:",
      "            tree = _ast.parse(code)",
      "            for node in tree.body:",
      "                if isinstance(node, _ast.Expr):",
      "                    v = eval(compile(_ast.Expression(node.value), '<chunk>', 'eval'), __main__.__dict__)",
      "                    if v is not None and type(v).__name__ == 'DataFrame':",
      "                        flush(); out.append(dict(kind='data', value=v))",
      "                    elif v is not None and not type(v).__module__.startswith('matplotlib') and not (isinstance(v, list) and v and type(v[0]).__module__.startswith('matplotlib')):",
      "                        print(repr(v))",
      "                else:",
      "                    exec(compile(_ast.Module([node], []), '<chunk>', 'exec'), __main__.__dict__)",
      "            figs()",
      "        except BaseException as e:",
      "            flush(); out.append(dict(kind='error', text=''.join(_tb.format_exception_only(type(e), e)).strip()))",
      "    flush()",
      "    return out"), collapse = "\n"), convert = TRUE)
  }
  nb_plots$py$`_rsm_run`(paste(code, collapse = "\n"), prefix)
}

# RStudio defines `params` from the YAML header when a chunk is run.
nb_params <- function(req) {
  if (!nzchar(req$yaml %||% "") || !requireNamespace("knitr", quietly = TRUE)) return()
  if (exists("params", envir = globalenv(), inherits = FALSE) && !identical(nb_plots$params_doc, req$doc)
    && is.null(attr(get("params", globalenv()), "rsm"))) return()
  if (identical(nb_plots$params_doc, req$doc) && identical(nb_plots$params_yaml, req$yaml)
    && exists("params", envir = globalenv(), inherits = FALSE)) return()
  try(silent = TRUE, {
    kp <- knitr::knit_params(strsplit(req$yaml, "\n", fixed = TRUE)[[1L]], evaluate = TRUE)
    if (length(kp)) {
      p <- lapply(kp, function(x) x$value)
      names(p) <- vapply(kp, function(x) x$name, "")
      assign("params", structure(p, rsm = TRUE), envir = globalenv())
      nb_plots$params_doc <- req$doc
      nb_plots$params_yaml <- req$yaml
    }
  })
}
`%||%` <- function(a, b) if (is.null(a)) b else a

nb <- function(id) {
  req <- nb_read_request(id)
  req$id <- id
  # replace the echoed ".rs$nb(...)" line by the code
  if (identical(Sys.getenv("TERM_PROGRAM"), "vscode")) cat("\033[1A\033[2K\r")
  dir.create(req$outdir, recursive = TRUE, showWarnings = FALSE)
  if (is.function(rsm$history_append)) try(rsm$history_append(req$code), silent = TRUE)
  wd <- getwd()
  root <- if (isNamespaceLoaded("knitr")) knitr::opts_knit$get("root.dir")
  target <- if (length(root) && nzchar(root[1L])) root[1L] else req$wd
  if (nzchar(target %||% "") && dir.exists(target)) setwd(target)
  started <- getwd()
  emit("nb", id = id, kind = "start")
  nb_params(req)
  on.exit({
    if (!identical(getwd(), started)) {
      emit("nb", id = id, kind = "warning", text = paste0("The working directory was changed to ", getwd(),
        " inside a notebook chunk. The working directory will be reset when the chunk is finished running. ",
        "Use the knitr root.dir option in the setup chunk to change the working directory for notebook chunks."))
    }
    if (dir.exists(wd)) setwd(wd)
  })
  nb_run(req, function(out) {
    if (tolower(req$engine) == "r" || tolower(req$engine) == "webr") nb_exec_r(req, out) else nb_exec_other(req, out)
  })
  invisible()
}

commands$nb_has <- function(q) list(ok = requireNamespace(q$pkg, quietly = TRUE))
