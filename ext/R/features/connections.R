# Connections pane: RStudio's Connections Contract.
# Packages that support RStudio's Connections pane (odbc, sparklyr, connections, bigrquery, ...) call
#   getOption("connectionObserver")$connectionOpened(type, host, displayName, icon, connectCode, disconnect,
#     listObjectTypes, listObjects, listColumns, previewObject, actions, connectionObject)
# and $connectionClosed(type, host) / $connectionUpdated(type, host, hint). This file implements that observer,
# keeps the open connections in a registry, tells the extension about them ("connections" events) and answers
# the pane's questions through rpc commands (conn_*).
# DBI connections made without such a package (e.g. dbConnect(RSQLite::SQLite(), ...)) are picked up from the
# global environment after each top-level command and explored through DBI.
# Evaluated inside the bridge environment: emit, js, arr, commands, hooks are in scope.

conns <- new.env(parent = emptyenv())   # key -> entry (list)
conn_auto <- new.env(parent = emptyenv()) # global variable name -> key (DBI connections found in .GlobalEnv)

conn_key <- function(type, host) paste0(type, "\r", host)
conn_chr <- function(x, default = "") {
  x <- tryCatch(as.character(x), error = function(e) character())
  if (length(x) == 0L || is.na(x[[1L]])) default else x[[1L]]
}

# listObjectTypes() -> list(<type> = list(icon = <path>|NULL, contains = "data" | <nested types>))
conn_norm_types <- function(x, depth = 0L) {
  if (!is.list(x) || is.null(names(x)) || depth > 8L) return(NULL)
  out <- list()
  for (n in names(x)) {
    if (!nzchar(n)) next
    t <- x[[n]]
    icon <- NULL
    contains <- NULL
    if (is.list(t)) {
      if (!is.null(t$icon)) icon <- conn_chr(t$icon, NULL)
      if (identical(t$contains, "data")) contains <- "data"
      else if (is.list(t$contains)) contains <- conn_norm_types(t$contains, depth + 1L)
    }
    out[[n]] <- list(icon = icon, contains = contains)
  }
  if (length(out)) out else NULL
}

conn_public <- function(e) {
  acts <- list()
  if (is.list(e$actions) && length(e$actions) && !is.null(names(e$actions))) {
    for (n in names(e$actions)) {
      if (!nzchar(n)) next
      a <- e$actions[[n]]
      acts[[length(acts) + 1L]] <- list(name = n, icon = if (is.list(a)) conn_chr(a$icon, NULL) else NULL)
    }
  }
  list(type = e$type, host = e$host, displayName = e$displayName, icon = e$icon,
    connectCode = e$connectCode, types = e$types, actions = acts, auto = isTRUE(e$auto),
    opened = e$opened)
}

conn_list <- function() {
  keys <- sort(ls(conns, all.names = TRUE))
  lapply(keys, function(k) conn_public(get(k, envir = conns)))
}

conn_emit <- function(opened = NULL, closed = NULL) {
  emit("connections", connections = conn_list(), opened = opened, closed = closed, pid = Sys.getpid())
}

conn_register <- function(type, host, displayName = NULL, icon = NULL, connectCode = "", disconnect = NULL,
                          listObjectTypes = NULL, listObjects = NULL, listColumns = NULL, previewObject = NULL,
                          actions = NULL, connectionObject = NULL, auto = FALSE) {
  type <- conn_chr(type, "Connection")
  host <- conn_chr(host, "")
  types <- NULL
  if (is.function(listObjectTypes)) {
    types <- tryCatch(conn_norm_types(listObjectTypes()), error = function(e) NULL)
  }
  if (is.null(types)) types <- list(table = list(icon = NULL, contains = "data"))
  icon <- conn_chr(icon, "")
  if (nzchar(icon) && !file.exists(icon)) icon <- ""
  e <- list(type = type, host = host, displayName = conn_chr(displayName, if (nzchar(host)) host else type),
    icon = if (nzchar(icon)) normalizePath(icon, "/", mustWork = FALSE) else NULL,
    connectCode = paste(conn_chr(connectCode, ""), collapse = "\n"), disconnect = disconnect,
    listObjects = listObjects, listColumns = listColumns, previewObject = previewObject,
    actions = actions, connectionObject = connectionObject, types = types, auto = auto,
    opened = as.numeric(Sys.time()))
  key <- conn_key(type, host)
  assign(key, e, envir = conns)
  key
}

conn_unregister <- function(key) {
  if (exists(key, envir = conns, inherits = FALSE)) rm(list = key, envir = conns)
  for (n in ls(conn_auto, all.names = TRUE)) {
    if (identical(get(n, envir = conn_auto), key)) rm(list = n, envir = conn_auto)
  }
}

# ---- the observer -------------------------------------------------------------------------------
conn_observer <- list(
  connectionOpened = function(type, host, displayName = NULL, icon = NULL, connectCode = "", disconnect = NULL,
                              listObjectTypes = NULL, listObjects = NULL, listColumns = NULL,
                              previewObject = NULL, actions = NULL, connectionObject = NULL, ...) {
    try(silent = TRUE, {
      key <- conn_register(type, host, displayName, icon, connectCode, disconnect, listObjectTypes,
        listObjects, listColumns, previewObject, actions, connectionObject)
      conn_emit(opened = key)
    })
    invisible(NULL)
  },
  connectionClosed = function(type, host, ...) {
    try(silent = TRUE, {
      key <- conn_key(conn_chr(type, "Connection"), conn_chr(host, ""))
      conn_unregister(key)
      conn_emit(closed = key)
    })
    invisible(NULL)
  },
  connectionUpdated = function(type, host, hint = "", ...) {
    try(silent = TRUE, emit("connections.updated", key = conn_key(conn_chr(type, "Connection"), conn_chr(host, "")),
      hint = conn_chr(hint, "")))
    invisible(NULL)
  }
)
options(connectionObserver = conn_observer)

# ---- DBI connections created without a Connections-aware package -----------------------------------
conn_dbi_quote <- function(con, name) {
  tryCatch(as.character(DBI::dbQuoteIdentifier(con, name)), error = function(e) paste0("\"", gsub("\"", "\"\"", name), "\""))
}

conn_dbi_entry <- function(var, con) {
  cls <- class(con)[[1L]]
  info <- tryCatch(DBI::dbGetInfo(con), error = function(e) list())
  dbname <- conn_chr(info$dbname, "")
  if (!nzchar(dbname) && methods::.hasSlot(con, "dbname")) dbname <- conn_chr(methods::slot(con, "dbname"), "")
  is_sqlite <- identical(cls, "SQLiteConnection")
  is_duck <- identical(cls, "duckdb_connection")
  type <- if (is_sqlite) "SQLite" else if (is_duck) "DuckDB" else sub("Connection$", "", cls)
  host <- if (nzchar(dbname)) dbname else var
  shown <- if (is_sqlite || is_duck) {
    if (dbname %in% c("", ":memory:")) paste0(var, " (in-memory)") else basename(dbname)
  } else host
  db <- if (dbname %in% c("", ":memory:")) ":memory:" else dbname
  home <- normalizePath("~", "/", mustWork = FALSE)
  if (startsWith(db, paste0(home, "/"))) db <- paste0("~", substring(db, nchar(home) + 1L))
  code <- if (is_sqlite) {
    sprintf("library(DBI)\n%s <- dbConnect(RSQLite::SQLite(), %s)", var, encodeString(db, quote = "\""))
  } else if (is_duck) {
    sprintf("library(DBI)\n%s <- dbConnect(duckdb::duckdb(), dbdir = %s)", var, encodeString(db, quote = "\""))
  } else ""
  objects_sql <- function() {
    if (is_sqlite) {
      df <- DBI::dbGetQuery(con, "SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name")
      return(data.frame(name = df$name, type = df$type, stringsAsFactors = FALSE))
    }
    if (is_duck) {
      df <- tryCatch(DBI::dbGetQuery(con, "SELECT table_name AS name, CASE WHEN table_type = 'VIEW' THEN 'view' ELSE 'table' END AS type FROM information_schema.tables WHERE table_schema = current_schema() ORDER BY table_name"),
        error = function(e) NULL)
      if (!is.null(df)) return(data.frame(name = df$name, type = df$type, stringsAsFactors = FALSE))
    }
    tb <- sort(DBI::dbListTables(con))
    data.frame(name = tb, type = rep("table", length(tb)), stringsAsFactors = FALSE)
  }
  target <- function(...) {
    a <- list(...)
    nm <- if (!is.null(a$table)) a$table else a$view
    conn_chr(nm, "")
  }
  list(
    type = type, host = host, displayName = shown, connectCode = code,
    disconnect = function() DBI::dbDisconnect(con),
    listObjectTypes = function() list(table = list(contains = "data"), view = list(contains = "data")),
    listObjects = function(...) objects_sql(),
    listColumns = function(...) {
      t <- target(...)
      if (is_sqlite) {
        df <- DBI::dbGetQuery(con, paste0("PRAGMA table_info(", conn_dbi_quote(con, t), ")"))
        return(data.frame(name = df$name, type = ifelse(nzchar(df$type), tolower(df$type), "?"), stringsAsFactors = FALSE))
      }
      df <- DBI::dbGetQuery(con, paste0("SELECT * FROM ", conn_dbi_quote(con, t), " LIMIT 0"))
      data.frame(name = names(df), type = vapply(df, function(v) class(v)[[1L]], ""), stringsAsFactors = FALSE)
    },
    previewObject = function(rowLimit, ...) {
      t <- target(...)
      DBI::dbGetQuery(con, paste0("SELECT * FROM ", conn_dbi_quote(con, t), " LIMIT ", as.integer(rowLimit)))
    },
    connectionObject = con
  )
}

conn_scan <- function() {
  ge <- globalenv()
  seen <- character()
  if ("DBI" %in% loadedNamespaces()) {
    contract <- Filter(function(e) !isTRUE(e$auto), lapply(ls(conns, all.names = TRUE), get, envir = conns))
    for (n in ls(ge)) {
      if (bindingIsActive(n, ge)) next
      x <- tryCatch(get(n, envir = ge, inherits = FALSE), error = function(e) NULL)
      if (!isS4(x) || !methods::is(x, "DBIConnection")) next
      if (inherits(x, "OdbcConnection")) next  # odbc reports its own connections
      if (any(vapply(contract, function(e) identical(e$connectionObject, x), NA))) next
      if (!isTRUE(tryCatch(DBI::dbIsValid(x), error = function(e) FALSE))) next
      seen <- c(seen, n)
      known <- if (exists(n, envir = conn_auto, inherits = FALSE)) get(n, envir = conn_auto) else NULL
      if (!is.null(known) && exists(known, envir = conns, inherits = FALSE) &&
          identical(get(known, envir = conns)$connectionObject, x)) next
      if (!is.null(known)) conn_unregister(known)
      e <- tryCatch(conn_dbi_entry(n, x), error = function(e) NULL)
      if (is.null(e)) next
      key <- conn_register(e$type, e$host, e$displayName, NULL, e$connectCode, e$disconnect, e$listObjectTypes,
        e$listObjects, e$listColumns, e$previewObject, NULL, e$connectionObject, auto = TRUE)
      assign(n, key, envir = conn_auto)
      conn_emit(opened = key)
    }
  }
  # variables removed or connections closed (e.g. dbDisconnect(con) typed in the console)
  for (n in setdiff(ls(conn_auto, all.names = TRUE), seen)) {
    key <- get(n, envir = conn_auto)
    rm(list = n, envir = conn_auto)
    if (exists(key, envir = conns, inherits = FALSE) && isTRUE(get(key, envir = conns)$auto)) {
      rm(list = key, envir = conns)
      conn_emit(closed = key)
    }
  }
  invisible()
}

hooks$connections <- function() {
  if ("DBI" %in% loadedNamespaces() || length(ls(conn_auto, all.names = TRUE))) conn_scan()
}

# ---- rpc commands -----------------------------------------------------------------------------------
conn_get <- function(q) {
  key <- conn_key(conn_chr(q$type, "Connection"), conn_chr(q$host, ""))
  if (!exists(key, envir = conns, inherits = FALSE)) stop("The connection is not open")
  get(key, envir = conns)
}

# object path from the query: p1=<type>\t<name>, p2=..., in order (catalog, schema, table ...)
conn_path <- function(q) {
  nm <- names(q)
  idx <- grep("^p[0-9]+$", nm)
  idx <- idx[order(as.integer(substring(nm[idx], 2L)))]
  args <- list()
  for (i in idx) {
    v <- conn_chr(q[[i]], "")
    tab <- regexpr("\t", v, fixed = TRUE)
    if (tab < 1L) next
    args[[substring(v, 1L, tab - 1L)]] <- substring(v, tab + 1L)
  }
  args
}

conn_df_rows <- function(df, a = "name", b = "type") {
  if (is.null(df) || !is.data.frame(df) || !nrow(df)) return(list())
  nms <- as.character(df[[a]])
  tys <- if (b %in% names(df)) as.character(df[[b]]) else rep("", length(nms))
  lapply(seq_along(nms), function(i) list(name = nms[[i]], type = if (is.na(tys[[i]])) "" else tys[[i]]))
}

commands$conn_list <- function(q) {
  conn_scan()
  list(connections = conn_list(), pid = Sys.getpid())
}

commands$conn_objects <- function(q) {
  e <- conn_get(q)
  if (!is.function(e$listObjects)) return(list(objects = list()))
  df <- do.call(e$listObjects, conn_path(q))
  rows <- conn_df_rows(df)
  if (length(rows) > 10000L) rows <- rows[seq_len(10000L)]
  list(objects = rows)
}

commands$conn_columns <- function(q) {
  e <- conn_get(q)
  if (!is.function(e$listColumns)) return(list(columns = list()))
  list(columns = conn_df_rows(do.call(e$listColumns, conn_path(q))))
}

conn_format_col <- function(v) {
  out <- tryCatch({
    if (inherits(v, "blob")) vapply(v, function(x) sprintf("blob[%d B]", length(x)), "")
    else if (is.list(v)) vapply(v, function(x) paste0("<", class(x)[[1L]], ">"), "")
    else if (is.factor(v)) as.character(v)
    else if (is.character(v)) v
    else if (is.numeric(v) && is.null(attr(v, "class"))) as.character(v)
    else format(v, trim = TRUE, justify = "none")
  }, error = function(e) rep("?", NROW(v)))
  out <- as.character(out)
  na <- tryCatch(is.na(v), error = function(e) FALSE)
  if (is.logical(na) && length(na) == length(out)) out[na] <- NA_character_
  arr(out)
}

commands$conn_preview <- function(q) {
  e <- conn_get(q)
  if (!is.function(e$previewObject)) stop("This connection cannot preview objects")
  limit <- suppressWarnings(as.integer(conn_chr(q$limit, "1000")))
  if (is.na(limit) || limit < 1L) limit <- 1000L
  df <- do.call(e$previewObject, c(list(rowLimit = limit), conn_path(q)))
  df <- as.data.frame(df, stringsAsFactors = FALSE)
  if (nrow(df) > limit) df <- df[seq_len(limit), , drop = FALSE]
  cols <- lapply(names(df), function(n) list(name = n, type = class(df[[n]])[[1L]], values = conn_format_col(df[[n]])))
  list(columns = cols, rows = nrow(df), limit = limit)
}

commands$conn_disconnect <- function(q) {
  e <- conn_get(q)
  key <- conn_key(e$type, e$host)
  if (is.function(e$disconnect)) e$disconnect()
  if (exists(key, envir = conns, inherits = FALSE)) {
    conn_unregister(key)
    conn_emit(closed = key)
  }
  list(ok = TRUE)
}

commands$conn_action <- function(q) {
  e <- conn_get(q)
  a <- if (is.list(e$actions)) e$actions[[conn_chr(q$name, "")]] else NULL
  if (!is.list(a) || !is.function(a$callback)) stop("Unknown action")
  a$callback()
  list(ok = TRUE)
}

# A new R session starts with no open connection.
conn_emit()
