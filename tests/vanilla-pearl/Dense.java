import java.io.*;
import java.util.*;
import net.minecraft.core.BlockPos;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.entity.*;
import net.minecraft.world.entity.item.PrimedTnt;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.phys.Vec3;

class Experiment implements AutoCloseable {
  final ServerLevel w;
  int warm, tests, yes;
  boolean done;
  class Probe extends PrimedTnt {
    Probe(ServerLevel level, double x, double y, double z) {
      super(level,x,y,z,null);
    }
    @Override public boolean canCollideWith(Entity other) {
      boolean hit=super.canCollideWith(other);
      if(other instanceof PrimedTnt) {
        tests++;
        if(hit)yes++;
      }
      return hit;
    }
  }
  Experiment(ServerLevel world, String[] args) {
    w = world;
    w.setChunkForced(0,0,true);
    w.getChunk(0,0);
  }
  void beforeTick() {
    if(done||++warm<30||!w.areEntitiesActuallyLoadedAndTicking(new ChunkPos(0,0)))return;
    try (var out = new PrintWriter("dense.tsv")) {
      out.println("tnt\tarrangement\tchecks\ttrue\tmoved");
      for(int n:new int[]{1,14,100,400}) for(boolean apart:new boolean[]{false,true}) {
        var group=new ArrayList<Probe>();
        for(int i=0;i<n;i++){
          var e=apart?new Probe(w,1+2*(i%8),192.5+2*(i/64),1+2*((i/8)%8)):new Probe(w,8.5,200,8.5);
          if(!w.addFreshEntity(e)) throw new IllegalStateException("spawn");
          group.add(e);
        }
        tests=0;yes=0;
        int moved=0;
        for(var e:group){
          double before=e.getY();
          e.move(MoverType.SELF,new Vec3(0,-0.04,0));
          if(Math.abs(e.getY()-before+0.04)<1e-10)moved++;
        }
        out.println(n+"\t"+(apart?"spaced":"overlap")+"\t"+tests+"\t"+yes+"\t"+moved);
        for(var e:group)e.discard();
      }
      done=true;
    } catch(Exception e) {throw new RuntimeException(e);}
  }
  boolean step() {return done;}
  boolean clockDuringTrial() {return false;}
  public void close() {}
}
