# Load data ----------------------------------------------------------------
library(stats)
data <- mtcars |> subset(cyl > 4)

# Model --------------------------------------------------------------------
fit <- lm(mpg ~ wt + hp, data = data)
summary(fit)
plot(data$wt, data$mpg, main = "Weight vs MPG")
x <- c(1L, 2.5, NA, TRUE, NULL) # a comment
