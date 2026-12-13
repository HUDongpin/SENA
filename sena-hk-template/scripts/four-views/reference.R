#!/usr/bin/env Rscript
# Input contains only five-table records, simulation annotations and settings.
# No SENA, jENA or jSNA outputs are supplied to this process.
# Optional project-local installs leave the user's R library unchanged.
local_library <- file.path("..", ".tmp", "teacher-validation", "r-library")
if (dir.exists(local_library)) .libPaths(c(local_library, .libPaths()))
suppressPackageStartupMessages(library(rENA))
args <- commandArgs(trailingOnly = TRUE)
stopifnot(length(args) == 2L)
packages <- c("rENA", "sna", "igraph", "jsonlite", "irr", "icr")
versions <- c(R = as.character(getRversion()), sapply(packages, function(p) as.character(packageVersion(p))))
input <- jsonlite::read_json(args[1], simplifyVector = FALSE)
`%||%` <- function(x, y) if (is.null(x)) y else x
strings <- function(rows, key) vapply(rows, `[[`, "", key)
numbers <- function(rows, key, default = 1) vapply(rows, function(x) x[[key]] %||% default, 0)
normalize <- function(x, rule) {
  if (rule == "none") return(x)
  if (rule %in% c("log1p-max", "log-max")) x <- log1p(x)
  d <- if (rule == "frobenius") sqrt(sum(x^2)) else max(x)
  if (d > 0) x / d else x
}
# The pinned deterministic propagation uses max of opposing weights,
# ascending vertex visits and smallest label for ties. igraph is stochastic.
propagate <- function(x) {
  labels <- seq_len(nrow(x))
  for (step in 1:50) {
    before <- labels
    for (i in seq_along(labels)) {
      votes <- tapply(x[i, ], factor(labels, levels = seq_along(labels)), sum)
      if (max(votes, na.rm = TRUE) > 0) labels[i] <- which.max(votes)
    }
    if (identical(labels, before)) break
  }
  labels
}
membership_matrix <- function(labels) 1L * outer(as.integer(labels), as.integer(labels), "==")
social <- function(S, D, undirected) {
  mode <- if (undirected) "graph" else "digraph"
  binary <- 1 * (S > 0)
  d <- sna::geodist(binary, ignore.eval = TRUE)$gdist
  d[!is.finite(d) | d == 0] <- NA
  components <- sna::component.dist(binary, connected = "weak")$membership
  degree <- function(ignore) as.numeric(sna::degree(S, gmode = mode, cmode = "freeman", ignore.eval = ignore))
  sym <- pmax(S, t(S))
  diag(sym) <- 0
  labels <- propagate(sym)
  g <- igraph::graph_from_adjacency_matrix(sym, mode = "undirected", weighted = TRUE, diag = FALSE)
  set.seed(20261212)
  ig <- replicate(32, {
    fit <- igraph::cluster_label_prop(g, weights = igraph::E(g)$weight, initial = seq_len(nrow(S)))
    all(membership_matrix(igraph::membership(fit)) == membership_matrix(labels))
  })
  density <- as.numeric(sna::gden(S, mode = mode, ignore.eval = TRUE))
  reciprocity <- if (any(D > 0)) as.numeric(sna::grecip(D, measure = "edgewise")) else 0
  list(sna = list(degree = degree(TRUE), strength = degree(FALSE), density = density,
         tieCount = round(density * sna::nties(S, mode = mode)), reciprocity = reciprocity,
         component = membership_matrix(components), componentCount = length(unique(components)),
         largestComponentSize = max(table(components)), connected = as.integer(length(unique(components)) == 1),
         betweenness = as.numeric(sna::betweenness(binary, gmode = mode, cmode = if (undirected) "undirected" else "directed",
                                                  ignore.eval = TRUE, rescale = FALSE))),
       geodesics = list(reachable = rowSums(!is.na(d)), closeness = apply(d, 1, function(x)
          if (all(is.na(x))) 0 else 1 / mean(x, na.rm = TRUE)),
          averagePathLength = if (all(is.na(d))) 0 else mean(d, na.rm = TRUE)),
       community = membership_matrix(labels), igraphExact = sum(ig))
}

# Matrix construction via incidence products. A stanza contributes once to W
# and once per participating person to G, including supportive participation.
blocks <- function(data, opt) {
  p <- strings(data$people, "id")
  k <- strings(data$codebook, "id")
  n <- length(p)
  m <- length(k)
  replies <- data$interactions
  z <- data$coded_segments
  incidence <- function(rows, ids) outer(rows, ids, "==") * 1
  D <- crossprod(incidence(strings(replies, "source"), p),
                 incidence(strings(replies, "target"), p) * numbers(replies, "weight"))
  S <- if (opt$undirectedSocial) D + t(D) else D
  A <- incidence(strings(z, "personId"), p)
  C <- t(vapply(z, function(x) as.numeric(k %in% x$codes), numeric(m)))
  T <- t(vapply(z, function(x) as.numeric(p %in% x$targetPersonIds), numeric(n)))
  weights <- if (opt$bridgeWeightRule == "confidence") numbers(z, "confidence") else 1
  B <- crossprod(A, C * weights)
  CP <- if (any(T > 0)) crossprod(C * weights, T) else t(B)
  unit <- strings(z, "unitId")
  stanza <- strings(z, "stanzaId")
  key <- paste(nchar(unit), unit, stanza, sep = "/")
  Z <- incidence(key, unique(key))
  X <- 1 * (crossprod(Z, C) > 0)
  Y <- 1 * (crossprod(A, Z) > 0)
  W <- crossprod(X)
  diag(W) <- 0
  ij <- combn(m, 2)
  pairs <- function(x) x[, ij[1, ], drop = FALSE] * x[, ij[2, ], drop = FALSE]
  G <- Y %*% pairs(X)
  direct <- t(vapply(seq_len(n), function(i) {
    byPerson <- 1 * (crossprod(Z, C * A[, i]) > 0)
    colSums(pairs(byPerson))
  }, numeric(ncol(ij))))
  raw <- list(S = S, W = W, B_PC = B, B_CP = CP, G = G)
  norm <- lapply(raw, normalize, rule = opt$normalization)
  fusion <- rbind(cbind(opt$alpha * norm$S, opt$gamma * norm$B_PC),
                  cbind(opt$gamma * norm$B_CP, opt$beta * norm$W))
  s <- social(S, D, opt$undirectedSocial)
  strength <- s$sna$strength
  contribution <- rowSums(B)
  brokerage <- drop(G %*% (1 / (0.5 + W[t(ij)])))
  standard <- function(x) if (all(x == x[1])) 0 * x else (x - mean(x)) / sqrt(mean((x - mean(x))^2))
  bridge <- .5 * standard(strength) + .3 * standard(contribution) + .2 * standard(brokerage)
  neighbor <- S %*% B
  denom <- sqrt(rowSums(B^2) * rowSums(neighbor^2))
  person <- list(socialStrength = strength, socialDegree = s$sna$degree,
    epistemicContribution = contribution, conceptBrokerage = brokerage, bridgeScore = bridge,
    epistemicDiversity = apply(B, 1, function(x) { pr <- x[x > 0] / sum(x); -sum(pr * log(pr)) }),
    alignment = ifelse(denom > 0, rowSums(B * neighbor) / denom, 0))
  c(list(raw = raw, normalized = norm, Y = Y, direct = direct, independentCP = as.numeric(any(T > 0)),
         fusion = fusion, degreeVector = rowSums(fusion), person = person,
         concept = list(weightedDegree = rowSums(W), totalContribution = colSums(B))), s)
}

# Fit to fresh coded rows, never to SENA's W or its projected coordinates.
rena <- function(data, rotation = "svd", reference = NULL) {
  z <- data$coded_segments
  z <- z[order(numbers(z, "turnIndex"), strings(z, "segmentId"))]
  ids <- strings(data$people, "id")
  keys <- strings(data$codebook, "id")
  who <- strings(z, "personId")
  rows <- data.frame(personId = who, unitId = strings(z, "unitId"), stanzaId = strings(z, "stanzaId"),
                     group = strings(data$people, "group")[match(who, ids)],
                     role = strings(data$people, "role")[match(who, ids)])
  for (code in keys) rows[[code]] <- vapply(z, function(x) as.numeric(code %in% x$codes), 0) * numbers(z, "confidence")
  acc <- rENA::ena.accumulate.data(units = rows["personId"], conversation = rows[c("unitId", "stanzaId")],
    codes = rows[keys], metadata = rows[c("group", "role")], model = "EndPoint", weight.by = "binary",
    window = "MovingStanzaWindow", window.size.back = 2, window.size.forward = 0)
  if (rotation == "mean") {
    grp <- sort(unique(rows$group))
    selectors <- lapply(grp, function(g) unique(rows$personId[rows$group == g]))
    fit <- rENA::ena.make.set(acc, rotation.by = rENA::ena.rotate.by.mean, rotation.params = list(groups = selectors))
  } else if (!is.null(reference)) {
    fit <- rENA::ena.make.set(acc, rotation.set = reference)
  } else {
    fit <- rENA::ena.make.set(acc)
  }
  dims <- names(fit$model$variance)[1:2]
  edges <- as.character(fit$rotation$rotation.matrix$codes)
  units <- as.character(fit$points$personId)
  matrix_of <- function(x, columns, column = "personId", labels = units) {
    df <- as.data.frame(x)
    idx <- match(labels, df[[column]])
    stopifnot(!anyNA(idx), !anyDuplicated(idx), length(idx) == nrow(df))
    unname(as.matrix(data.frame(lapply(df[idx, columns, drop = FALSE], as.numeric))))
  }
  # rENA does not return fitted centroids when a borrowed rotation is supplied.
  cors <- if (is.null(reference)) rENA::ena.correlations(fit)
  # An rENA basis can be narrower than the edge space when there are
  # fewer units than edges. On new rows the omitted directions can vary.
  # The trace of edge covariance gives the complete orthonormal denominator.
  centered <- matrix_of(fit$model$points.for.projection, edges)
  points <- matrix_of(fit$points, dims)
  varianceAll <- apply(points, 2, var) / sum(apply(centered, 2, var))
  line <- matrix_of(fit$line.weights, edges)
  incidence <- outer(edges, keys, Vectorize(function(edge, code)
    .5 * (code %in% strsplit(edge, " & ", fixed = TRUE)[[1]])))
  mass <- line %*% incidence
  share <- mass / pmax(1e-4, rowSums(mass))
  # SVD-based check against the pinned JS solver's 1e-10 ridge. Preserve
  # the unmodified official node fit below even for ill-conditioned data.
  decomposition <- svd(share)
  mult <- decomposition$d / (decomposition$d^2 + 1e-10)
  ridgeNodes <- decomposition$v %*% (mult * crossprod(decomposition$u, points))
  nodes <- matrix_of(fit$rotation$nodes, dims, "code", keys)
  list(fit = fit, output = list(
    units = units, codes = keys, edges = edges, dims = dims,
    counts = matrix_of(fit$connection.counts, edges), weights = line, centered = centered,
    retained = length(fit$model$variance), varianceAll = varianceAll, ridgeNodes = ridgeNodes,
    spectrum = if (rotation == "svd") as.numeric(fit$rotation$eigenvalues),
    nodeRank = qr(share)$rank, nodeCondition = if (qr(share)$rank == ncol(share)) kappa(share, exact = TRUE),
    center = as.numeric(fit$rotation$center.vec[edges]),
    rotation = matrix_of(fit$rotation$rotation.matrix, dims, "codes", edges),
    points = points, nodes = nodes,
    centroids = if (is.null(reference)) matrix_of(fit$model$centroids, dims, "unit") else share %*% nodes,
    variance = as.numeric(fit$model$variance[1:2]),
    pearson = if (!is.null(cors)) as.numeric(cors$pearson), spearman = if (!is.null(cors)) as.numeric(cors$spearman)))
}

# Distances are invariant to eigenvector signs and rotations of a complete tied subspace.
spectral <- function(A) {
  n <- nrow(A)
  I <- diag(n)
  deg <- rowSums(A)
  inv <- diag(ifelse(deg == 0, 0, 1 / sqrt(deg)))
  S <- (A + t(A)) / 2
  L <- diag(rowSums(S)) - S
  spec <- eigen(L, symmetric = TRUE)
  pos <- rev(which(spec$values > 1e-9))
  out <- list(laplacian = diag(deg) - A, normalized = I - inv %*% A %*% inv,
              regularized = I - A / (deg + .05), walk = A / ifelse(deg == 0, 1, deg),
              symmetrized = S,
              directedSpectrum = rev(eigen(diag(deg) - S, symmetric = TRUE, only.values = TRUE)$values))
  if (any(deg <= 1e-12)) return(out)
  out$eigenvalues <- rev(spec$values)
  if (length(pos) >= 2 && (length(pos) == 2 || diff(spec$values[pos[2:3]]) > 1e-8)) {
    out$mapDistances <- as.matrix(dist(spec$vectors[, pos[1:2]]))
  }
  if (length(pos) != n - 1) return(out)
  # Inverse on the mean-zero subspace without using the TS spectral formula.
  Lplus <- solve(L + 1 / n) - 1 / n
  out$commute <- sum(S) * (outer(diag(Lplus), diag(Lplus), "+") - 2 * Lplus)
  g <- igraph::graph_from_adjacency_matrix(S, mode = "undirected", weighted = TRUE, diag = FALSE)
  D <- igraph::distances(g, weights = 1 / igraph::E(g)$weight)
  fit <- stats::cmdscale(as.dist(D), k = 2, eig = TRUE)
  out$shortest <- D
  out$minimumGramEigenvalue <- min(fit$eig)
  if (fit$eig[2] - fit$eig[3] > 1e-8) {
    out$mdsDistances <- as.matrix(dist(fit$points))
    out$stress <- sqrt(sum((out$mdsDistances - D)^2) / sum(D^2))
    out$maxDistortion <- max(abs(out$mdsDistances - D))
  }
  out
}

# Independent stress iteration using igraph geodesics and matrix operations.
# A rigid pose cannot change distances or principal ordering up to reflection.
layout_reference <- function(S, B) {
  n <- nrow(S)
  g <- igraph::graph_from_adjacency_matrix(S + t(S), mode = "undirected", weighted = TRUE, diag = FALSE)
  D <- igraph::distances(g, weights = 1 / sqrt(igraph::E(g)$weight))
  diameter <- max(D[is.finite(D)])
  D[!is.finite(D)] <- 2 * diameter
  theta <- 2 * pi * (0:(n - 1)) / n
  xy <- cbind(cos(theta), sin(theta))
  weights <- 1 / D^2
  diag(weights) <- 0
  for (i in 1:600) {
    distances <- as.matrix(dist(xy))
    ratio <- weights * D / pmax(distances, 1e-9)
    xy <- ((weights - ratio) %*% xy + rowSums(ratio) * xy) / rowSums(weights)
  }
  fit <- function(z) {
    z <- scale(z, center = TRUE, scale = FALSE)
    .84 * z / max(sqrt(rowSums(z^2)))
  }
  xy <- fit(xy)
  gap <- min(.34, 1.12 / sqrt(n))
  for (iter in 1:400) {
    if (min(dist(xy)) >= gap - .0001) break
    for (i in 1:(n-1)) for (j in (i+1):n) {
      v <- xy[j,] - xy[i,]
      r <- sqrt(sum(v^2))
      if (r >= gap - .0001) next
      change <- v / r * ((gap - r) / 2 + .0001)
      xy[i,] <- xy[i,] - change
      xy[j,] <- xy[j,] + change
    }
    xy <- fit(xy)
  }
  orderP <- order(prcomp(xy)$x[,1])
  M <- B[orderP,,drop = FALSE]
  m <- ncol(M)
  if (m > 14) {
    bary <- function(z) {
      means <- sapply(seq_len(m), function(j) if (sum(z[,j])) weighted.mean(seq_len(n), z[,j]) else (n+1)/2)
      order(means, seq_len(m)) - 1L
    }
    return(list(distances = as.matrix(dist(xy)), order = orderP - 1L, forward = bary(M), reverse = bary(M[n:1,])))
  }
  # Put the first code on the left and independently minimize remaining cost.
  # Reversing both bands leaves the optimum unchanged.
  penalties <- t(M) %*% lower.tri(matrix(0, n, n)) %*% M
  memo <- rep(NA_real_, 2^m)
  optimum <- function(ids) {
    if (length(ids) < 2) return(0)
    key <- sum(2^(ids-1)) + 1
    if (is.na(memo[key])) memo[key] <<- min(vapply(ids, function(i)
      sum(penalties[i, setdiff(ids, i)]) + optimum(setdiff(ids, i)), 0))
    memo[key]
  }
  list(distances = as.matrix(dist(xy)), order = orderP - 1L, crossings = optimum(seq_len(m)))
}

stage_data <- function(data, stage) {
  if (is.null(stage)) return(data)
  for (key in c("interactions", "utterances", "coded_segments")) {
    data[[key]] <- Filter(function(x) x$stage == stage, data[[key]])
  }
  data
}

window_summaries <- function(data, opt) {
  z <- data$coded_segments
  turns <- sort(unique(numbers(z, "turnIndex")))
  stages <- unique(strings(z[order(numbers(z, "turnIndex"))], "stage"))
  if (opt$mode == "stage") {
    ranges <- lapply(stages, function(label) range(numbers(z, "turnIndex")[strings(z, "stage") == label]))
  } else if (opt$mode == "moving-window") {
    idx <- seq.int(1L, length(turns), by = opt$movingWindowStep)
    last <- which(idx + opt$movingWindowSize - 1 >= length(turns))[1]
    if (!is.na(last)) idx <- idx[seq_len(last)]
    ranges <- lapply(idx, function(j) c(turns[j], turns[min(length(turns), j + opt$movingWindowSize - 1)]))
  } else {
    ranges <- lapply(turns, function(t) t + c(-1, 1) * opt$turnWindowRadius)
  }
  totals <- t(vapply(seq_along(ranges), function(i) {
    limits <- ranges[[i]]
    keep <- function(x) {
      if (opt$mode == "stage") x$stage == stages[i] else x$turnIndex >= limits[1] && x$turnIndex <= limits[2]
    }
    rows <- Filter(keep, z)
    edges <- Filter(keep, data$interactions)
    windows <- split(rows, interaction(strings(rows, "unitId"), strings(rows, "stanzaId"), drop = TRUE))
    pairs <- sum(vapply(windows, function(w) choose(length(unique(unlist(lapply(w, `[[`, "codes")))), 2), 0))
    c(limits, length(rows), length(edges), sum(numbers(edges, "weight")), pairs, length(unlist(lapply(rows, `[[`, "codes"))))
  }, numeric(7)))
  raw <- totals[,5:7,drop = FALSE]
  cbind(totals, sweep(raw, 2, pmax(1, apply(raw, 2, max)), "/"))
}

# Replay the published seeded resampling contract with base R arithmetic.
# order-statistic positions round halves up, and p.adjust is run on the
# same four-decimal p values as the application's suite.
comparison <- function(person, roster, config) {
  group <- strings(roster, "group")
  keys <- strings(roster, "id")
  rng <- function(seed) {
    function() {
      seed <<- (1664525 * seed + 1013904223) %% 2^32
      seed / 2^32
    }
  }
  limits <- function(x) sort(x)[1 + floor((length(x) - 1) * c(.025, .975) + .5)]
  results <- lapply(seq_along(config$metrics), function(i) {
    x <- person[[config$metrics[[i]]]]
    get <- function(g) x[order(keys)][group[order(keys)] == g]
    a <- get("A")
    b <- get("B")
    delta <- mean(a) - mean(b)
    n <- length(a) + length(b)
    pooled <- sqrt(((length(a) - 1) * var(a) + (length(b) - 1) * var(b)) / (n - 2))
    start <- config$seed + (i - 1) * 101
    perm <- rng(start)
    boot <- rng(start + 7919)
    sample_mean <- function(v) mean(v[1 + floor(replicate(length(v), boot()) * length(v))])
    null <- replicate(config$iterations, {
      v <- c(a, b)
      for (j in n:2) {
        k <- floor(perm() * j) + 1L
        v[c(j, k)] <- v[c(k, j)]
      }
      mean(head(v, length(a))) - mean(tail(v, length(b)))
    })
    resamples <- replicate(config$iterations, sample_mean(a) - sample_mean(b))
    # Account for summation roundoff in mathematically tied partitions.
    tol <- 4 * .Machine$double.eps * n * max(abs(c(a, b)))
    p <- (1 + sum(abs(null) >= abs(delta) - tol)) / (1 + length(null))
    c(mean(a), mean(b), delta, pooled, delta / pooled, delta / pooled * (1 - 3 / (4*n-9)),
      p, limits(null), limits(resamples), head(null, 20), head(resamples, 20))
  })
  table <- do.call(rbind, results)
  list(statistics = table, adjusted = p.adjust(round(table[,7], 4), "holm"))
}
agreement <- function(rows) {
  a <- do.call(rbind, lapply(rows, unlist)) * 1
  list(alpha = icr::krippalpha(t(a), metric = "nominal")$alpha,
       irrAlpha = irr::kripp.alpha(t(a), method = "nominal")$value,
       pairAlpha = irr::kripp.alpha(t(a[, 1:2]), method = "nominal")$value,
       kappa = combn(ncol(a), 2, FUN = function(cols) irr::kappa2(a[, cols])$value),
       disagreements = sum(apply(a, 1, function(x) length(unique(x)) > 1)))
}

# Independently resample the observed binary stanza-by-code incidence matrix.
# Never use TS edge lists, the winning pair or a JS permutation as inputs.
report_check <- function(data, result, opt) {
  keys <- strings(data$codebook, "id")
  z <- data$coded_segments
  groups <- vapply(z, function(r) paste(r$unitId, r$stanzaId, sep = "\r"), "")
  active <- t(vapply(unique(groups), function(g)
    1 * (keys %in% unlist(lapply(z[groups == g], `[[`, "codes"))), numeric(length(keys))))
  pairs <- combn(length(keys), 2)
  W <- crossprod(active)
  chosen <- pairs[, which.max(W[t(pairs)])]
  observed <- W[chosen[1], chosen[2]]
  probe <- function(repeats) {
    state <- 20260608
    index <- function(n) {
      state <<- (1664525 * state + 1013904223) %% 2^32
      floor(n * state / 2^32) + 1
    }
    relabeled <- replicate(repeats, {
      ids <- seq_along(keys)
      for (j in length(ids):2) {
        q <- index(j)
        ids[c(q, j)] <- ids[c(j, q)]
      }
      new <- active[, order(ids), drop = FALSE]
      crossprod(new)[chosen[1], chosen[2]]
    })
    boot <- replicate(repeats, {
      sampled <- replicate(nrow(active), index(nrow(active)))
      crossprod(active[sampled, , drop = FALSE])[chosen[1], chosen[2]]
    })
    stats <- function(x) c(mean(x), sort(x)[1 + floor((length(x)-1)*c(.025,.975))], head(x, 12))
    c(observed, (1 + sum(relabeled >= observed)) / (repeats + 1), stats(relabeled), stats(boot))
  }
  totals <- function(rule) {
    x <- lapply(result$raw, normalize, rule = rule)
    c(sum(x$S)/(1 + as.numeric(opt$undirectedSocial)), sum(x$W)/2,
      sum(x$B_PC) + result$independentCP * sum(x$B_CP))
  }
  multipliers <- rbind(rep(1,3), c(.5,1,1), c(1.5,1,1), c(1,.5,1), c(1,1.5,1), c(1,1,.5), c(1,1,1.5))
  block <- rbind(sweep(multipliers, 2, totals(opt$normalization), "*"),
                 t(vapply(c("max", "frobenius", "log1p-max"), totals, numeric(3))))
  block <- sweep(block, 2, c(opt$alpha, opt$beta, opt$gamma), "*")
  list(default = probe(12), extended = probe(100), sensitivity = cbind(block, rowSums(block), rowSums(block) - sum(block[1,])))
}

main <- function() {
  cases <- list()
  for (case in input$cases) {
    corpus <- input$datasets[[case$dataset]]
    data <- stage_data(corpus, case$stage)
    opt <- case$options
    result <- blocks(data, opt)
    result$temporal <- window_summaries(data, opt$temporal)
    result$spectral <- spectral(result$fusion)
    if (isTRUE(case$layout)) {
      result$layout <- layout_reference(result$raw$S, result$raw$B_PC)
      result$report <- report_check(data, result, opt)
    }
    if (!is.null(case$ena)) {
      shared <- if (case$ena == "shared") rena(corpus)$fit$rotation else NULL
      result$ena <- rena(data, case$ena, shared)$output
    }
    if (isTRUE(case$inference)) result$inference <- comparison(result$person, data$people, input$comparison)
    cases[[case$name]] <- result
  }
  jsonlite::write_json(list(versions = as.list(versions), cases = cases,
    reliability = lapply(input$ratings, agreement)), args[2], auto_unbox = TRUE, digits = NA, na = "null", null = "null")
}
if (length(input$cases)) main()
