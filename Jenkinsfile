/**
 * VBSPU Dashboard — Jenkins deploy pipeline
 *
 * Mirrors .github/workflows/deploy.yml (GitHub Actions stays enabled).
 * Trigger: manual "Build Now" or GitHub webhook / Poll SCM.
 *
 * Required Jenkins credentials (Manage Jenkins → Credentials):
 *   ssh-deploy-key   SSH Username with private key  (server login)
 *   deploy-host      Secret text                    (e.g. 1.2.3.4)
 *   deploy-path      Secret text                    (/var/www/html/vbspu-dashboard...)
 *
 * Required Jenkins tool:
 *   NodeJS installation named "Node20" (Manage Jenkins → Tools)
 */
pipeline {
  agent any

  options {
    timestamps()
    disableConcurrentBuilds()
    buildDiscarder(logRotator(numToKeepStr: '20'))
  }

  tools {
    nodejs 'Node20'
  }

  environment {
    FRONTEND_DIST = 'frontend/dist/vbspu-dashboard/browser'
  }

  stages {
    stage('Checkout') {
      steps {
        checkout scm
      }
    }

    stage('Build frontend') {
      steps {
        dir('frontend') {
          sh 'npm ci'
          sh 'npm run build'
        }
      }
    }

    stage('Deploy') {
      steps {
        withCredentials([
          sshUserPrivateKey(
            credentialsId: 'ssh-deploy-key',
            keyFileVariable: 'SSH_KEY',
            usernameVariable: 'SSH_USER'
          ),
          string(credentialsId: 'deploy-host', variable: 'SSH_HOST'),
          string(credentialsId: 'deploy-path', variable: 'DEPLOY_PATH')
        ]) {
          sh '''
            set -e
            mkdir -p ~/.ssh
            chmod 700 ~/.ssh
            ssh-keyscan -H "$SSH_HOST" >> ~/.ssh/known_hosts 2>/dev/null || true
            chmod 600 "$SSH_KEY"

            echo "==> Sync frontend"
            rsync -avz --delete \
              -e "ssh -i $SSH_KEY -o StrictHostKeyChecking=yes" \
              "$FRONTEND_DIST/" \
              "$SSH_USER@$SSH_HOST:$DEPLOY_PATH/frontend/"

            echo "==> Sync backend"
            rsync -avz --delete \
              --exclude '.env' \
              --exclude 'node_modules' \
              --exclude '.cache' \
              -e "ssh -i $SSH_KEY -o StrictHostKeyChecking=yes" \
              backend/ \
              "$SSH_USER@$SSH_HOST:$DEPLOY_PATH/backend/"

            echo "==> Install deps & restart PM2"
            ssh -i "$SSH_KEY" -o StrictHostKeyChecking=yes "$SSH_USER@$SSH_HOST" \
              "set -e
               cd '$DEPLOY_PATH/backend'
               npm ci --omit=dev
               pm2 update || true
               pm2 delete vbspu-api 2>/dev/null || true
               pm2 start ecosystem.config.cjs --update-env
               pm2 save
               pm2 status vbspu-api"
          '''
        }
      }
    }
  }

  post {
    success {
      echo "Deploy OK — frontend + backend live via PM2 vbspu-api"
    }
    failure {
      echo "Deploy FAILED — check Console Output. GitHub Actions deploy is unchanged."
    }
  }
}
