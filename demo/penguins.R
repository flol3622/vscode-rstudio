# Setup ---------------------------------------------------------------
library(ggplot2)

birds <- na.omit(penguins)
pal <- c(Adelie = "#E69F00", Chinstrap = "#CC79A7", Gentoo = "#0072B2")

# Summary -------------------------------------------------------------
mass <- aggregate(body_mass ~ species + sex, data = birds, FUN = mean)

dimorphism <- function(df) {
  f <- df$body_mass[df$sex == "female"]
  m <- df$body_mass[df$sex == "male"]
  mean(m) / mean(f) - 1
}
sapply(split(birds, birds$species), dimorphism)

# Plot ----------------------------------------------------------------
ggplot(birds, aes(flipper_len, body_mass, colour = species)) +
  geom_point(size = 2, alpha = 0.8) +
  geom_smooth(method = "lm", formula = y ~ x, se = FALSE) +
  scale_colour_manual(values = pal) +
  labs(x = "Flipper length (mm)", y = "Body mass (g)") +
  theme_minimal(base_size = 13) + theme(legend.position = "top")
fit <- lm(body_mass ~ flipper_len + species, data = birds)
coef(fit)
