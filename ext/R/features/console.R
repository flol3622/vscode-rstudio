# Console / Session feature: an "idle" signal after every top-level command (the extension uses it to
# clear the "R is busy" state of the Interrupt button) and a tiny status command.
# Evaluated inside the bridge environment: emit, commands and hooks are in scope.

console_idle_count <- 0

hooks$console_idle <- function() {
  console_idle_count <<- console_idle_count + 1
  emit("console.idle", n = console_idle_count, wd = getwd())
}

commands$console_status <- function(q) {
  list(pid = Sys.getpid(), wd = getwd(), idle = console_idle_count,
    version = paste(R.version$major, R.version$minor, sep = "."))
}
