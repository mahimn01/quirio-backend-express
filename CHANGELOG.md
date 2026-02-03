## [1.16.1](https://github.com/mahimn01/quirio-backend-express/compare/v1.16.0...v1.16.1) (2025-05-15)


### Bug Fixes

* changed claude model in configmap.yaml ([9ed2c95](https://github.com/mahimn01/quirio-backend-express/commit/9ed2c95a0365e218d89c1842312fe32cbaaa9bd1))

# [1.16.0](https://github.com/mahimn01/quirio-backend-express/compare/v1.15.6...v1.16.0) (2025-05-15)


### Features

* added system health check at v1/system/health for kubernetes, currently not a robust and complete implementation, but enough for alpha version. And fixed health check URL in k8s/deployment ([104b372](https://github.com/mahimn01/quirio-backend-express/commit/104b3724880f3fb168e4f16a1fa2fe2b1e3af1df))

## [1.15.6](https://github.com/mahimn01/quirio-backend-express/compare/v1.15.5...v1.15.6) (2025-05-15)


### Bug Fixes

* changed pg pass to be under 100 characters ([94eebd3](https://github.com/mahimn01/quirio-backend-express/commit/94eebd3bf687dcccbc81fa659e2d8cd50e8bb1f9))

## [1.15.5](https://github.com/mahimn01/quirio-backend-express/compare/v1.15.4...v1.15.5) (2025-05-15)


### Bug Fixes

* edited deployment.yaml k8 setting for name mismatch ([435a9ea](https://github.com/mahimn01/quirio-backend-express/commit/435a9eaa619dafbdaa1e92ed7c192eee1469c797))

## [1.15.4](https://github.com/mahimn01/quirio-backend-express/compare/v1.15.3...v1.15.4) (2025-05-15)


### Bug Fixes

* edited deploy.yml, fixed syntax error ([4eb2259](https://github.com/mahimn01/quirio-backend-express/commit/4eb2259b1f0c56f1c04c1b83c6f5c9966ba4c693))

## [1.15.3](https://github.com/mahimn01/quirio-backend-express/compare/v1.15.2...v1.15.3) (2025-05-15)


### Bug Fixes

* edited deploy.yml changed ([ad5aa85](https://github.com/mahimn01/quirio-backend-express/commit/ad5aa85267c416b2ca768ff73f1201ac33f4d48b))

## [1.15.2](https://github.com/mahimn01/quirio-backend-express/compare/v1.15.1...v1.15.2) (2025-05-15)


### Bug Fixes

* edited deploy.yml Kustomize Patch Changes ([caa5b20](https://github.com/mahimn01/quirio-backend-express/commit/caa5b2028faa32db4ed360854217c9af1e93ec62))

## [1.15.1](https://github.com/mahimn01/quirio-backend-express/compare/v1.15.0...v1.15.1) (2025-05-15)


### Bug Fixes

* edited deploy.yml to find staging artifact error ([6968a5c](https://github.com/mahimn01/quirio-backend-express/commit/6968a5c6fa897b463a74748c0d2a169433456a47))

# [1.15.0](https://github.com/mahimn01/quirio-backend-express/compare/v1.14.0...v1.15.0) (2025-05-15)


### Features

* removed gke portion from deploy.yml temporarily to test staging only ([72b7e5a](https://github.com/mahimn01/quirio-backend-express/commit/72b7e5af37dd1fb6665d741487e2a968c08105cc))

# [1.14.0](https://github.com/mahimn01/quirio-backend-express/compare/v1.13.1...v1.14.0) (2025-05-15)


### Features

* added change to deploy.yml to fix error ([a2f074c](https://github.com/mahimn01/quirio-backend-express/commit/a2f074c8b27ddca19a8eed7af890af8e42e255a5))

## [1.13.1](https://github.com/mahimn01/quirio-backend-express/compare/v1.13.0...v1.13.1) (2025-05-15)


### Bug Fixes

* fix syntax error in deploy.yml ([ee98bbb](https://github.com/mahimn01/quirio-backend-express/commit/ee98bbb517d609b855dc3af6c29dc61115f00e88))

# [1.13.0](https://github.com/mahimn01/quirio-backend-express/compare/v1.12.1...v1.13.0) (2025-05-15)


### Features

* Changed config.ts and database.ts to be more robust and started using google secrets and changed multiple other files to handle envs better. ([a8f6916](https://github.com/mahimn01/quirio-backend-express/commit/a8f6916d781f342a3abd1b89d0b8feb8051a1144))

## [1.12.1](https://github.com/mahimn01/quirio-backend-express/compare/v1.12.0...v1.12.1) (2025-05-15)


### Bug Fixes

* Move glob to production dependencies ([03fdb75](https://github.com/mahimn01/quirio-backend-express/commit/03fdb757983cccae1da505b29cd1d9b89d66b814))

# [1.12.0](https://github.com/mahimn01/quirio-backend-express/compare/v1.11.0...v1.12.0) (2025-05-14)


### Features

* docker/build-push-action@v5 to build images for both linux/amd64 (for typical cloud deployments like GKE) AND linux/arm64 (for your local kind on ARM). ([8773e1d](https://github.com/mahimn01/quirio-backend-express/commit/8773e1d997d5bf3f7040ee7bb567dbb5af8477c5))

# [1.11.0](https://github.com/mahimn01/quirio-backend-express/compare/v1.10.0...v1.11.0) (2025-05-14)


### Features

* Add imagePullSecrets to deployment for private Docker Hub repo try 3 ([c2468f4](https://github.com/mahimn01/quirio-backend-express/commit/c2468f427633ea19b8fca4df0e8472c229999097))

# [1.10.0](https://github.com/mahimn01/quirio-backend-express/compare/v1.9.0...v1.10.0) (2025-05-14)


### Features

* Add imagePullSecrets to deployment for private Docker Hub repo try 2 ([0891342](https://github.com/mahimn01/quirio-backend-express/commit/0891342e8dd9997efcc908e1021dd7d4faf9530b))

# [1.9.0](https://github.com/mahimn01/quirio-backend-express/compare/v1.8.0...v1.9.0) (2025-05-13)


### Features

* Add imagePullSecrets to deployment for private Docker Hub repo ([ec4ff66](https://github.com/mahimn01/quirio-backend-express/commit/ec4ff66c539fcecf755d5bd78e03d6bdcdf821eb))

# [1.8.0](https://github.com/mahimn01/quirio-backend-express/compare/v1.7.0...v1.8.0) (2025-05-13)


### Features

* changed deploy.yml to be more local dev focused for now with commented prod workflow ([de644a8](https://github.com/mahimn01/quirio-backend-express/commit/de644a85e0a79019e0f3a0d29748afed5c0db584))

# [1.7.0](https://github.com/mahimn01/quirio-backend-express/compare/v1.6.0...v1.7.0) (2025-05-13)


### Features

* changed K8 deploy.yml (debug version 2) ([b1e069b](https://github.com/mahimn01/quirio-backend-express/commit/b1e069bc71358c6f95ab6bf6314d797916ecb4c2))

# [1.6.0](https://github.com/mahimn01/quirio-backend-express/compare/v1.5.0...v1.6.0) (2025-05-12)


### Features

* changed K8 deploy.yml (debug version) ([cd41dd7](https://github.com/mahimn01/quirio-backend-express/commit/cd41dd798322eedd5fcaf2aa388e9aaaff376d2b))

# [1.5.0](https://github.com/mahimn01/quirio-backend-express/compare/v1.4.0...v1.5.0) (2025-05-12)


### Features

* changed K8 deploy.yml ([66f0687](https://github.com/mahimn01/quirio-backend-express/commit/66f06873b6982df10387bb5db16c11bb9288c70f))

# [1.4.0](https://github.com/mahimn01/quirio-backend-express/compare/v1.3.4...v1.4.0) (2025-05-12)


### Features

* Add Kustomize overlay directory structure ([eb17f05](https://github.com/mahimn01/quirio-backend-express/commit/eb17f05d56b874f9ab831d5aecda07cf848fdb19))

## [1.3.4](https://github.com/mahimn01/quirio-backend-express/compare/v1.3.3...v1.3.4) (2025-05-12)


### Bug Fixes

* **ci:** INTENSE DEBUGGING for Deploy to Staging ([01ec0f0](https://github.com/mahimn01/quirio-backend-express/commit/01ec0f0026441ec05c8077df3642e19198abce57))

## [1.3.3](https://github.com/mahimn01/quirio-backend-express/compare/v1.3.2...v1.3.3) (2025-05-12)


### Bug Fixes

* **ci:** Explicitly checkout the tag that triggered the workflow ([5a4beee](https://github.com/mahimn01/quirio-backend-express/commit/5a4beee9b2c1d898b8c4c3d5c004100def829563))

## [1.3.2](https://github.com/mahimn01/quirio-backend-express/compare/v1.3.1...v1.3.2) (2025-05-12)


### Bug Fixes

* Remove base k8s/namespace.yaml, will define in overlays ([8848688](https://github.com/mahimn01/quirio-backend-express/commit/8848688a2df3ce454db7a7c08b6d206750a10a31))

## [1.3.1](https://github.com/mahimn01/quirio-backend-express/compare/v1.3.0...v1.3.1) (2025-05-12)


### Bug Fixes

* **ci:** removed k8s/namespace.yaml ([7f0cb98](https://github.com/mahimn01/quirio-backend-express/commit/7f0cb98afef5c18d22b6589c32353aa57ead1604))

# [1.3.0](https://github.com/mahimn01/quirio-backend-express/compare/v1.2.0...v1.3.0) (2025-05-12)


### Features

* changed the K8 manifest settings to fix error ([bfca066](https://github.com/mahimn01/quirio-backend-express/commit/bfca066b1a69979de37e1d55bf9a3f21416ade02))

# [1.2.0](https://github.com/mahimn01/quirio-backend-express/compare/v1.1.0...v1.2.0) (2025-05-12)


### Features

* Test, fixed gitignore, added debug to deploy.yml ([30df926](https://github.com/mahimn01/quirio-backend-express/commit/30df9268dde43a496c22deafb89135bd5ce2ce68))
* Test, fixed gitignore, added debug to deploy.yml ([5ca68f1](https://github.com/mahimn01/quirio-backend-express/commit/5ca68f1f0f773f06f64e8e7cf54493b8c5dab0a6))

# [1.1.0](https://github.com/mahimn01/quirio-backend-express/compare/v1.0.0...v1.1.0) (2025-05-12)


### Features

* Final test of deployment trigger ([be154eb](https://github.com/mahimn01/quirio-backend-express/commit/be154eb02a243f8bf92dba9dec892a4f60679b38))

# 1.0.0 (2025-05-12)


### Bug Fixes

* **ci:** Correctly capture and set semantic-release outputs ([31675e8](https://github.com/mahimn01/quirio-backend-express/commit/31675e8430bebaf78f9a3625190487c080603744))
* **ci:** Provide token to checkout action for semantic-release ([ce0a3f5](https://github.com/mahimn01/quirio-backend-express/commit/ce0a3f5e585d51b5c27426d785f7fd85c71482f5))
* Dockerfile to reduce vulnerabilities ([805fdf4](https://github.com/mahimn01/quirio-backend-express/commit/805fdf452c9da82e4addabfc09f8eccb50dc3dfb))
* Dockerfile to reduce vulnerabilities ([351e874](https://github.com/mahimn01/quirio-backend-express/commit/351e874e03d1ac68ebbca68b74b2a94ea0e8ac88))
* Dockerfile to reduce vulnerabilities ([16e8e2e](https://github.com/mahimn01/quirio-backend-express/commit/16e8e2e72686195866adfaa475ff7b41546d45a8))
* package.json & package-lock.json to reduce vulnerabilities ([e7b094f](https://github.com/mahimn01/quirio-backend-express/commit/e7b094f91d2db25b1fff256c6b3d0e72eb1e7c87))
* **prettier:** update prettier configs ([6970f61](https://github.com/mahimn01/quirio-backend-express/commit/6970f616fa1c96c0ab44b123d873e14b7e17b96d))


### Features

* changed dockerhub username ([e1db19e](https://github.com/mahimn01/quirio-backend-express/commit/e1db19e8177a85cfbbf35018400384ae7b77cbbb))
* changed version chekcing in deploy.yaml ([5ff74b2](https://github.com/mahimn01/quirio-backend-express/commit/5ff74b214dcf7b252052a668049fc35bdaef04a4))
* Implement backend CI/CD and K8s manifests for Kind staging ([c491a82](https://github.com/mahimn01/quirio-backend-express/commit/c491a82d4edf0e65eace5cfbf09c82dd557282fb))
* Implement backend CI/CD and K8s manifests for Kind staging ([8983198](https://github.com/mahimn01/quirio-backend-express/commit/8983198a54742a4e3ba20ff4d66c0ae938dbe6b1))
* Implement backend CI/CD and K8s manifests for Kind staging ([057535a](https://github.com/mahimn01/quirio-backend-express/commit/057535aa1831ecca6a3977f06ddd35d9c1ba0be7))
* Implement backend CI/CD and K8s manifests for Kind staging (fix 2) and fixed linting errors ([6313821](https://github.com/mahimn01/quirio-backend-express/commit/63138211efbac72d3c949e3badf084f2a122c8db))
* Improve semantic-release JSON output parsing ([88417d8](https://github.com/mahimn01/quirio-backend-express/commit/88417d88c15a35004f8a12a7aadf4de607fa1175))
* Modify the actions/checkout@v4 step in your build_and_push_docker job to fetch all history when a tag is being checked out. The fetch-depth: 0 (unshallow) is generally more reliable for checking out arbitrary tags or commits. ([532d94b](https://github.com/mahimn01/quirio-backend-express/commit/532d94b37d07a7668702fd29eebca2387a4dd833))
* Test new tag detection method ([a94104b](https://github.com/mahimn01/quirio-backend-express/commit/a94104b17539fe9aa3f717bdad60240a1ddc9fb6))
* Test new tag detection method, Try 2 ([4048878](https://github.com/mahimn01/quirio-backend-express/commit/4048878d5ef9d8548d01f786aebb37e75bef3f02))
* Test new tag detection method, Try 2 ([9d3c488](https://github.com/mahimn01/quirio-backend-express/commit/9d3c488ec8c5e99eafb3acd99dd75dbeff68dbe9))
* Trigger release for CI debugging ([3d7ebb9](https://github.com/mahimn01/quirio-backend-express/commit/3d7ebb9ffbcc61f79e7ed492fe3e96a5a3888866))

# [1.0.0-dev.9](https://github.com/mahimn01/quirio-backend-express/compare/v1.0.0-dev.8...v1.0.0-dev.9) (2025-05-11)


### Features

* changed version chekcing in deploy.yaml ([5ff74b2](https://github.com/mahimn01/quirio-backend-express/commit/5ff74b214dcf7b252052a668049fc35bdaef04a4))

# [1.0.0-dev.8](https://github.com/mahimn01/quirio-backend-express/compare/v1.0.0-dev.7...v1.0.0-dev.8) (2025-05-11)


### Features

* changed dockerhub username ([e1db19e](https://github.com/mahimn01/quirio-backend-express/commit/e1db19e8177a85cfbbf35018400384ae7b77cbbb))

# [1.0.0-dev.7](https://github.com/mahimn01/quirio-backend-express/compare/v1.0.0-dev.6...v1.0.0-dev.7) (2025-05-11)


### Features

* Test new tag detection method, Try 2 ([4048878](https://github.com/mahimn01/quirio-backend-express/commit/4048878d5ef9d8548d01f786aebb37e75bef3f02))
* Test new tag detection method, Try 2 ([9d3c488](https://github.com/mahimn01/quirio-backend-express/commit/9d3c488ec8c5e99eafb3acd99dd75dbeff68dbe9))

# [1.0.0-dev.6](https://github.com/mahimn01/quirio-backend-express/compare/v1.0.0-dev.5...v1.0.0-dev.6) (2025-05-11)


### Features

* Test new tag detection method ([a94104b](https://github.com/mahimn01/quirio-backend-express/commit/a94104b17539fe9aa3f717bdad60240a1ddc9fb6))

# [1.0.0-dev.5](https://github.com/mahimn01/quirio-backend-express/compare/v1.0.0-dev.4...v1.0.0-dev.5) (2025-05-11)


### Features

* Improve semantic-release JSON output parsing ([88417d8](https://github.com/mahimn01/quirio-backend-express/commit/88417d88c15a35004f8a12a7aadf4de607fa1175))

# [1.0.0-dev.4](https://github.com/mahimn01/quirio-backend-express/compare/v1.0.0-dev.3...v1.0.0-dev.4) (2025-05-11)


### Features

* Trigger release for CI debugging ([3d7ebb9](https://github.com/mahimn01/quirio-backend-express/commit/3d7ebb9ffbcc61f79e7ed492fe3e96a5a3888866))

# [1.0.0-dev.3](https://github.com/mahimn01/quirio-backend-express/compare/v1.0.0-dev.2...v1.0.0-dev.3) (2025-05-11)


### Bug Fixes

* **ci:** Correctly capture and set semantic-release outputs ([31675e8](https://github.com/mahimn01/quirio-backend-express/commit/31675e8430bebaf78f9a3625190487c080603744))

# [1.0.0-dev.2](https://github.com/mahimn01/quirio-backend-express/compare/v1.0.0-dev.1...v1.0.0-dev.2) (2025-05-11)


### Features

* Modify the actions/checkout@v4 step in your build_and_push_docker job to fetch all history when a tag is being checked out. The fetch-depth: 0 (unshallow) is generally more reliable for checking out arbitrary tags or commits. ([532d94b](https://github.com/mahimn01/quirio-backend-express/commit/532d94b37d07a7668702fd29eebca2387a4dd833))

# [1.0.0-dev.2](https://github.com/mahimn01/quirio-backend-express/compare/v1.0.0-dev.1...v1.0.0-dev.2) (2025-05-11)


### Features

* Modify the actions/checkout@v4 step in your build_and_push_docker job to fetch all history when a tag is being checked out. The fetch-depth: 0 (unshallow) is generally more reliable for checking out arbitrary tags or commits. ([532d94b](https://github.com/mahimn01/quirio-backend-express/commit/532d94b37d07a7668702fd29eebca2387a4dd833))

# 1.0.0-dev.1 (2025-05-11)


### Bug Fixes

* **ci:** Provide token to checkout action for semantic-release ([ce0a3f5](https://github.com/mahimn01/quirio-backend-express/commit/ce0a3f5e585d51b5c27426d785f7fd85c71482f5))
* Dockerfile to reduce vulnerabilities ([805fdf4](https://github.com/mahimn01/quirio-backend-express/commit/805fdf452c9da82e4addabfc09f8eccb50dc3dfb))
* Dockerfile to reduce vulnerabilities ([351e874](https://github.com/mahimn01/quirio-backend-express/commit/351e874e03d1ac68ebbca68b74b2a94ea0e8ac88))
* Dockerfile to reduce vulnerabilities ([16e8e2e](https://github.com/mahimn01/quirio-backend-express/commit/16e8e2e72686195866adfaa475ff7b41546d45a8))
* package.json & package-lock.json to reduce vulnerabilities ([e7b094f](https://github.com/mahimn01/quirio-backend-express/commit/e7b094f91d2db25b1fff256c6b3d0e72eb1e7c87))
* **prettier:** update prettier configs ([6970f61](https://github.com/mahimn01/quirio-backend-express/commit/6970f616fa1c96c0ab44b123d873e14b7e17b96d))


### Features

* Implement backend CI/CD and K8s manifests for Kind staging ([c491a82](https://github.com/mahimn01/quirio-backend-express/commit/c491a82d4edf0e65eace5cfbf09c82dd557282fb))
* Implement backend CI/CD and K8s manifests for Kind staging ([8983198](https://github.com/mahimn01/quirio-backend-express/commit/8983198a54742a4e3ba20ff4d66c0ae938dbe6b1))
* Implement backend CI/CD and K8s manifests for Kind staging ([057535a](https://github.com/mahimn01/quirio-backend-express/commit/057535aa1831ecca6a3977f06ddd35d9c1ba0be7))
* Implement backend CI/CD and K8s manifests for Kind staging (fix 2) and fixed linting errors ([6313821](https://github.com/mahimn01/quirio-backend-express/commit/63138211efbac72d3c949e3badf084f2a122c8db))
