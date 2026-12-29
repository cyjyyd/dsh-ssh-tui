/**
 * Ordinary unit tests must not persist credentials into the real user home,
 * registry, setx, or shell rc files. Importing the launch-env module under
 * `node --test` installs the same fake writer. This preload keeps that install
 * available for runners that load it explicitly. It never prints credential values.
 */
import { installOrdinaryTestLaunchEnv } from '../../lib/launch-env.js'

installOrdinaryTestLaunchEnv()
