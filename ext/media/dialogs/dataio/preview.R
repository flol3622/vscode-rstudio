# Preview helper of the import dialogs. Run in its own Rscript process (never in the user's console):
#   Rscript preview.R <mode> <package> <file> <expression>
# mode "check": prints whether <package> is installed. mode "preview": evaluates <expression> (which reads
# the file given as `.f`) and prints a JSON preview between <<<RSM>>> markers.
args <- commandArgs(TRUE)
mode <- args[1]; pkg <- args[2]; file <- args[3]; expr <- args[4]
options(warn = -1)

jstr <- function(x) {
  if (is.null(x) || length(x) == 0L || is.na(x)) return("null")
  x <- iconv(enc2utf8(as.character(x)), "UTF-8", "UTF-8", sub = "?")
  x <- gsub("\\", "\\\\", x, fixed = TRUE)
  x <- gsub("\"", "\\\"", x, fixed = TRUE)
  x <- gsub("[[:cntrl:]]", " ", x)
  paste0("\"", x, "\"")
}
jarr <- function(v) paste0("[", paste(vapply(v, jstr, ""), collapse = ","), "]")
finish <- function(body) cat("<<<RSM>>>", body, "<<<RSM>>>", sep = "")
fail <- function(msg, extra = "") finish(paste0("{\"ok\":false,\"error\":", jstr(msg), extra, "}"))

installed <- !nzchar(pkg) || requireNamespace(pkg, quietly = TRUE)
if (mode == "check") finish(paste0("{\"installed\":", if (installed) "true" else "false", "}"))
if (mode == "check") quit(save = "no")
if (!installed) {
  finish(paste0("{\"ok\":false,\"missing\":", jstr(pkg), "}"))
  quit(save = "no")
}

.f <- file
if (grepl("^(https?|ftp)://", file) && pkg %in% c("readxl", "haven")) {
  .f <- tempfile(fileext = paste0(".", tools::file_ext(sub("[?#].*$", "", file))))
  ok <- tryCatch({ utils::download.file(file, .f, quiet = TRUE, mode = "wb"); TRUE }, error = function(e) conditionMessage(e))
  if (!isTRUE(ok)) { fail(paste("Could not download the file:", ok)); quit(save = "no") }
}
.f <- path.expand(.f)

sheets <- ""
if (pkg == "readxl") {
  sh <- tryCatch(readxl::excel_sheets(.f), error = function(e) character())
  sheets <- paste0(",\"sheets\":", jarr(sh))
}

df <- tryCatch(eval(parse(text = expr)), error = function(e) e)
if (inherits(df, "error")) {
  fail(conditionMessage(df), sheets)
  quit(save = "no")
}
if (!is.data.frame(df)) { fail("The file did not produce a data frame.", sheets); quit(save = "no") }

nr <- min(nrow(df), 50L)
nc <- min(ncol(df), 200L)
df <- df[seq_len(nr), seq_len(nc), drop = FALSE]
typeOf <- function(x) {
  if (is.factor(x)) "factor"
  else if (inherits(x, "POSIXct")) "datetime"
  else if (inherits(x, "Date")) "date"
  else if (inherits(x, "hms") || inherits(x, "difftime")) "time"
  else if (is.numeric(x) && identical(mode, "preview") && pkg %in% c("readr", "readxl", "haven")) { if (is.integer(x)) "integer" else "double" }
  else class(x)[1]
}
cols <- vapply(seq_len(nc), function(i) {
  x <- df[[i]]
  vals <- tryCatch(as.character(x), error = function(e) tryCatch(format(x), error = function(e2) rep(NA_character_, nr)))
  if (length(vals) != nr) vals <- rep(NA_character_, nr)
  paste0("{\"name\":", jstr(names(df)[i]), ",\"type\":", jstr(typeOf(x)), ",\"values\":", jarr(vals), "}")
}, "")
finish(paste0("{\"ok\":true,\"rows\":", nr, ",\"columns\":[", paste(cols, collapse = ","), "]", sheets, "}"))
